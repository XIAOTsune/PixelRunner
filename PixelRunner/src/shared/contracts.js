/**
 * @typedef {object} BridgeRequest
 * @property {string} id
 * @property {string} method
 * @property {unknown[]} args
 * @property {1} [captureTransfer]
 *
 * @typedef {object} BridgeError
 * @property {string} message
 * @property {string | number | null} errorCode
 * @property {string} errorMessage
 * @property {number} [httpStatus]
 * @property {unknown} raw
 *
 * @typedef {object} BridgeResponse
 * @property {string} id
 * @property {unknown} result
 * @property {BridgeError | null} error
 *
 * @typedef {object} ScheduledTask
 * @property {string} taskId
 * @property {string} status
 * @property {string} [queueMode]
 * @property {number} [createdAt]
 * @property {number} [updatedAt]
 */
export {};
