"""Export the ABPN LiteRT and ModelScope models for PixelRunner WebGL2.

Requires numpy and tflite. Pass the downloaded .tflite.gz files or their
decompressed .tflite equivalents followed by the target assets directory.
Use --tfjs with the upstream TensorFlow.js 4.22.0 UMD bundle to prepare the
isolated browser runtime alongside the models. --inpaint takes the original
ModelScope joint checkpoint and also requires PyTorch (CPU is sufficient).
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
JOINT_SHA256 = "c9e1388b19d9334c90db08308c86de208f535920ee381ae8a9cb63484a78351a"
INPAINT_NAME = "skin-inpaint-128-gpu"
STORAGE = ("fp16", "fp16-gzip", "int8-gzip")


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


def write_model(output, name, config, parameters, storage, bits=8):
    weights = []
    payload = bytearray()
    for index, array in parameters:
        half = array.astype("<f2")
        weight = {"id": index, "shape": list(array.shape), "offset": len(payload), "length": array.size}
        if storage == "int8-gzip" and array.ndim == 4:
            # Symmetric storage quantization along HWIO's output-channel axis.
            fp32 = half.astype("<f4")
            limit = 2 ** (bits - 1) - 1
            scales = np.max(np.abs(fp32), axis=(0, 1, 2)) / limit
            scales[scales == 0] = 1
            payload.extend(scales.astype("<f4").tobytes())
            payload.extend(np.clip(np.rint(fp32 / scales), -limit, limit).astype("i1").tobytes())
            weight["encoding"] = "int8"
        elif storage.endswith("-gzip"):
            # Separate low and high bytes to expose FP16 exponent locality to DEFLATE.
            payload.extend(half.reshape(-1).view("u1").reshape(-1, 2).T.tobytes())
        else:
            payload.extend(half.tobytes())
        weights.append(weight)
    config.update(version=1, weights=weights, weightBytes=len(payload))
    if storage == "int8-gzip":
        config["quantizationBits"] = bits
    if storage.endswith("-gzip"):
        config["storage"] = "gzip"
        payload = gzip.compress(payload, compresslevel=9, mtime=0)
    (output / f"{name}.bin").write_bytes(payload)
    (output / f"{name}.json").write_text(json.dumps(config, separators=(",", ":")), encoding="utf-8")
    print(f"{name}: {len(config['operations'])} ops, {storage}, {len(payload):,} bytes")


def export_model(file, output, storage):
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
    def weight(index):
        if graph.Tensors(index).Type() != tflite.TensorType.FLOAT32:
            raise ValueError(f"Unexpected weight type for tensor {index}")
        array = constant(index, "<f4")
        if not np.array_equal(array, array.astype("<f2").astype("<f4")):
            raise ValueError(f"Tensor {index} is not exactly representable as float16")
        return array.transpose(1, 2, 3, 0) if index in filters else array

    write_model(output, name, {
        "sourceSha256": MODELS[name],
        "input": {"id": graph.Inputs(0), "shape": shape(graph.Inputs(0))},
        "output": {"id": graph.Outputs(0), "shape": shape(graph.Outputs(0))},
        "operations": operations,
    }, ((index, weight(index)) for index in parameters), storage)


def export_inpainting(file, output, storage, bits, size):
    import torch

    checksum = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(chunk)
    if checksum.hexdigest() != JOINT_SHA256:
        raise ValueError(f"ModelScope checkpoint SHA-256 mismatch: {file}")
    state = torch.load(file, map_location="cpu", weights_only=True)["inpainting_net"]
    weights, operations = [], []
    next_id = 0

    def node():
        nonlocal next_id
        result = next_id
        next_id += 1
        return result

    def parameter(array):
        index = node()
        weights.append((index, array))
        return index

    def op(kind, inputs, args=()):
        index = node()
        operations.append({"type": kind, "inputs": inputs, "output": index, "args": args})
        return index

    def gated_conv(source, key, stride, activation, batch_norm):
        stride_pair = [stride, stride]
        pad = "same"
        if stride == 2:
            # PyTorch pads on both sides before striding. TF SAME on an even
            # input would shift the sample origin by one pixel.
            source = op("pad", [source], [[[0, 0], [1, 1], [1, 1], [0, 0]]])
            pad = "valid"
        kernel = state[f"{key}.conv.weight"].numpy()
        bias = state.get(f"{key}.conv.bias", torch.zeros(kernel.shape[0])).numpy()
        if batch_norm:
            # Fold inference-mode BatchNorm into the image convolution.
            scale = state[f"{key}.bn.weight"].numpy() / np.sqrt(state[f"{key}.bn.running_var"].numpy() + 1e-5)
            kernel = kernel * scale[:, None, None, None]
            bias = (bias - state[f"{key}.bn.running_mean"].numpy()) * scale + state[f"{key}.bn.bias"].numpy()
        image = op("conv_2d", [source, parameter(kernel.transpose(2, 3, 1, 0)), parameter(bias)],
                   [stride_pair, pad, "relu" if activation == "relu" else "linear", [1, 1]])
        if activation == "leaky":
            image = op("leaky_relu", [image], [0.2])
        gate = state[f"{key}.gate.weight"].numpy()
        gate_bias = state.get(f"{key}.gate.bias", torch.zeros(gate.shape[0])).numpy()
        gate = op("conv_2d", [source, parameter(gate.transpose(2, 3, 1, 0)), parameter(gate_bias)],
                  [stride_pair, pad, "linear", [1, 1]])
        return op("mul", [image, op("logistic", [gate])])

    start = node()
    skips = [start]
    for level in range(1, 7):
        skips.append(gated_conv(skips[-1], f"ec_images_{level}", 2, "relu", level > 1))
    current = skips[-1]
    for level in range(6, 0, -1):
        edge = size // (2 ** (level - 1))
        current = op("resize_nearest_neighbor", [current], [[edge, edge], False, False])
        current = op("concatenation", [current, skips[level - 1]], [3])
        current = gated_conv(current, f"dc_images_{level}", 1, "leaky" if level > 1 else "linear", level > 1)
    current = op("tanh", [current])
    write_model(output, INPAINT_NAME, {
        "sourceSha256": JOINT_SHA256,
        "input": {"id": start, "shape": [1, size, size, 4]},
        "output": {"id": current, "shape": [1, size, size, 3]},
        "operations": operations,
    }, weights, storage, bits)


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
    parser.add_argument("models", nargs="*", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--tfjs", type=Path)
    parser.add_argument("--storage", choices=STORAGE, default="fp16")
    parser.add_argument("--inpaint", type=Path, help="Official ModelScope joint_20210926.pth")
    parser.add_argument("--inpaint-storage", choices=STORAGE, default="fp16")
    parser.add_argument("--inpaint-bits", choices=(6, 7, 8), type=int, default=8,
                        help="Signed precision of inpainting kernels stored in int8 containers")
    parser.add_argument("--inpaint-size", choices=(128, 256, 512), type=int, default=128,
                        help="Square ABPN inpainting patch input size")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for path in args.models:
        export_model(path, args.output, args.storage)
    if args.inpaint:
        export_inpainting(args.inpaint, args.output, args.inpaint_storage, args.inpaint_bits, args.inpaint_size)
    if args.tfjs:
        prepare_runtime(args.tfjs, args.output)
