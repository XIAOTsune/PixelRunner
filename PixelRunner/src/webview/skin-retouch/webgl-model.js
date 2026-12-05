const operations = {
  conv_2d(tf, [input, filter, bias], [strides, pad, activation, dilations]) {
    return tf.fused.conv2d({ x: input, filter, bias, strides, pad, activation, dilations });
  },
  max_pool_2d: (tf, [input], args) => tf.maxPool(input, ...args),
  concatenation: (tf, inputs, [axis]) => tf.concat(inputs, axis),
  resize_bilinear: (tf, [input], args) => tf.image.resizeBilinear(input, ...args),
  resize_nearest_neighbor: (tf, [input], args) => tf.image.resizeNearestNeighbor(input, ...args),
  pad: (tf, [input], [padding]) => tf.pad(input, padding),
  leaky_relu: (tf, [input], [alpha]) => tf.leakyRelu(input, alpha),
  logistic: (tf, [input]) => tf.sigmoid(input),
  mul: (tf, inputs) => tf.mul(...inputs),
  sub: (tf, inputs) => tf.sub(...inputs)
};

function decodeWeights(bytes, { offset, length }) {
  const data = new DataView(bytes, offset, length * 2);
  const values = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const bits = data.getUint16(i * 2, true);
    const exponent = (bits >> 10) & 31;
    const fraction = bits & 1023;
    const sign = bits & 32768 ? -1 : 1;
    values[i] = sign * (exponent === 0 ? fraction * 2 ** -24 : (1 + fraction / 1024) * 2 ** (exponent - 15));
  }
  return values;
}

export function createSkinRetouchWebGlModel(tf, graph, bytes) {
  if (tf.getBackend() !== "webgl" || tf.env().getNumber("WEBGL_VERSION") !== 2) {
    throw new Error("Skin retouch neural inference requires a WebGL2 backend");
  }
  if (graph.version !== 1 || graph.weightBytes !== bytes.byteLength) {
    throw new Error("Invalid skin retouch graph or weight length");
  }
  const uses = new Map();
  for (const { type, inputs } of graph.operations) {
    if (!Object.hasOwn(operations, type)) throw new Error(`Unsupported skin retouch graph operation ${type}`);
    for (const id of inputs) uses.set(id, (uses.get(id) || 0) + 1);
  }

  const weights = new Map();
  try {
    for (const weight of graph.weights) {
      weights.set(weight.id, tf.tensor(decodeWeights(bytes, weight), weight.shape));
    }
  } catch (error) {
    tf.dispose([...weights.values()]);
    throw error;
  }

  return {
    inputShape: graph.input.shape,
    outputShape: graph.output.shape,
    async run(rgb) {
      const output = tf.tidy(() => {
        const tensors = new Map(weights);
        const remaining = new Map(uses);
        tensors.set(graph.input.id, tf.tensor4d(rgb, graph.input.shape));
        for (const { type, inputs, output: id, args } of graph.operations) {
          const value = tf.tidy(() => operations[type](tf, inputs.map((input) => tensors.get(input)), args));
          tensors.set(id, value);
          for (const input of inputs) {
            const count = remaining.get(input) - 1;
            remaining.set(input, count);
            if (count === 0 && !weights.has(input)) {
              tensors.get(input).dispose();
              tensors.delete(input);
            }
          }
        }
        return tensors.get(graph.output.id);
      });
      try {
        return await output.data();
      } finally {
        output.dispose();
      }
    },
    dispose() {
      tf.dispose([...weights.values()]);
      weights.clear();
    }
  };
}
