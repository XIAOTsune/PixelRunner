"""Export the two verified LiteRT models for the PixelRunner WebGL2 runner.

Requires numpy and tflite. Pass the downloaded .tflite.gz files or their
decompressed .tflite equivalents followed by the target assets directory.
Use --tfjs with the upstream TensorFlow.js 4.22.0 UMD bundle to prepare the
isolated browser runtime alongside the models.
"""

import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np
import tflite


MODELS = {
    "skin-smooth-512-gpu": "c50b14b594f5136bccbf35ff11ea20c075f681ad4d088ecbc24466cdab52b043",
    "skin-blemish-768-gpu": "8dce541ec9c75fec40e85433832b4c781b9b7d7f23dfcbc93635bd222fdccfc5",
}
OPERATORS = {value: name for name, value in vars(tflite.BuiltinOperator).items() if isinstance(value, int)}
ACTIVATIONS = {
    tflite.ActivationFunctionType.NONE: "linear",
    tflite.ActivationFunctionType.RELU: "relu",
}
PADDING = {tflite.Padding.SAME: "same", tflite.Padding.VALID: "valid"}
TFJS_SHA256 = "300dfae273d20b4046f46a06d735688f03675a807561e9bcb5f664eb2f3d2831"


def options(operator, cls):
    value = operator.BuiltinOptions()
    result = cls()
    result.Init(value.Bytes, value.Pos)
    return result


def graph_operation(operator, name, constant):
    inputs = operator.InputsAsNumpy().tolist()
    kind = name.lower()
    args = []
    if name == "CONV_2D":
        cfg = options(operator, tflite.Conv2DOptions)
        args = [[cfg.StrideH(), cfg.StrideW()], PADDING[cfg.Padding()],
                ACTIVATIONS[cfg.FusedActivationFunction()], [cfg.DilationHFactor(), cfg.DilationWFactor()]]
    elif name == "MAX_POOL_2D":
        cfg = options(operator, tflite.Pool2DOptions)
        if cfg.FusedActivationFunction() != tflite.ActivationFunctionType.NONE:
            raise ValueError("Unexpected pooling activation")
        args = [[cfg.FilterHeight(), cfg.FilterWidth()], [cfg.StrideH(), cfg.StrideW()], PADDING[cfg.Padding()]]
    elif name == "CONCATENATION":
        cfg = options(operator, tflite.ConcatenationOptions)
        if cfg.FusedActivationFunction() != tflite.ActivationFunctionType.NONE:
            raise ValueError("Unexpected concat activation")
        args = [cfg.Axis()]
    elif name in {"RESIZE_BILINEAR", "RESIZE_NEAREST_NEIGHBOR"}:
        cls = tflite.ResizeBilinearOptions if name == "RESIZE_BILINEAR" else tflite.ResizeNearestNeighborOptions
        cfg = options(operator, cls)
        args = [constant(inputs.pop(), "<i4").tolist(), cfg.AlignCorners(), cfg.HalfPixelCenters()]
    elif name == "PAD":
        args = [constant(inputs.pop(), "<i4").tolist()]
    elif name == "LEAKY_RELU":
        args = [options(operator, tflite.LeakyReluOptions).Alpha()]
    elif name in {"MUL", "SUB"}:
        cls = tflite.MulOptions if name == "MUL" else tflite.SubOptions
        if options(operator, cls).FusedActivationFunction() != tflite.ActivationFunctionType.NONE:
            raise ValueError("Unexpected arithmetic activation")
    elif name != "LOGISTIC":
        raise ValueError(f"Unsupported LiteRT operation: {name}")
    if operator.OutputsLength() != 1:
        raise ValueError(f"Unexpected output count for {name}")
    return {"type": kind, "inputs": inputs, "output": operator.Outputs(0), "args": args}


def export_model(file, output):
    name = file.name.removesuffix(".gz").removesuffix(".tflite")
    data = file.read_bytes()
    if file.suffix == ".gz":
        data = gzip.decompress(data)
    if name not in MODELS or hashlib.sha256(data).hexdigest() != MODELS[name]:
        raise ValueError(f"Unknown model or SHA-256 mismatch: {file}")
    model = tflite.Model.GetRootAsModel(data)
    if model.SubgraphsLength() != 1:
        raise ValueError("Expected one subgraph")
    graph = model.Subgraphs(0)

    def shape(index):
        return graph.Tensors(index).ShapeAsNumpy().tolist()

    def constant(index, dtype):
        buffer = model.Buffers(graph.Tensors(index).Buffer())
        return np.frombuffer(buffer.DataAsNumpy(), dtype=dtype).reshape(shape(index))

    operations = []
    filters = set()
    produced = set(graph.InputsAsNumpy().tolist())
    for i in range(graph.OperatorsLength()):
        op = graph.Operators(i)
        code = model.OperatorCodes(op.OpcodeIndex()).BuiltinCode()
        operation = graph_operation(op, OPERATORS[code], constant)
        operations.append(operation)
        produced.add(operation["output"])
        if operation["type"] == "conv_2d":
            filters.add(operation["inputs"][1])

    parameters = sorted({index for op in operations for index in op["inputs"]} - produced)
    weights = []
    byte_offset = 0
    with (output / f"{name}.bin").open("wb") as stream:
        for index in parameters:
            if graph.Tensors(index).Type() != tflite.TensorType.FLOAT32:
                raise ValueError(f"Unexpected weight type for tensor {index}")
            array = constant(index, "<f4")
            if index in filters:
                array = array.transpose(1, 2, 3, 0)  # LiteRT OHWI to TensorFlow.js HWIO
            packed = array.astype("<f2")
            if not np.array_equal(array, packed.astype("<f4")):
                raise ValueError(f"Tensor {index} is not exactly representable as float16")
            weights.append({"id": index, "shape": list(array.shape), "offset": byte_offset, "length": array.size})
            stream.write(packed.tobytes(order="C"))
            byte_offset += packed.nbytes
    config = {
        "version": 1, "sourceSha256": MODELS[name], "weights": weights, "weightBytes": byte_offset,
        "input": {"id": graph.Inputs(0), "shape": shape(graph.Inputs(0))},
        "output": {"id": graph.Outputs(0), "shape": shape(graph.Outputs(0))},
        "operations": operations,
    }
    (output / f"{name}.json").write_text(json.dumps(config, separators=(",", ":")), encoding="utf-8")
    print(f"{name}: {len(operations)} ops, {byte_offset:,} bytes")


def prepare_runtime(file, output):
    data = file.read_bytes()
    if hashlib.sha256(data).hexdigest() != TFJS_SHA256:
        raise ValueError("Expected the upstream TensorFlow.js 4.22.0 tf.min.js bundle")
    patches = {
        b".tf=e.tf||{}": b".PixelRunnerRetouchTf={}",
        b'try{regeneratorRuntime=t}catch(e){Function("r","regeneratorRuntime = r")(t)}': b"globalThis.regeneratorRuntime=t",
        b"_tfengine": b"pixelRunnerRetouch_tfengine",
        b"_tfGlobals": b"pixelRunnerRetouch_tfGlobals",
        b"//# sourceMappingURL=tf.min.js.map": b"",
    }
    for old, new in patches.items():
        if old not in data:
            raise ValueError(f"Unexpected TensorFlow.js bundle shape: {old!r}")
        data = data.replace(old, new)
    (output / "tf.min.js").write_bytes(data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("models", nargs="+", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--tfjs", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for path in args.models:
        export_model(path, args.output)
    if args.tfjs:
        prepare_runtime(args.tfjs, args.output)
