/** Neural diarization models (downloaded on first use from the Hugging Face Hub, never bundled). */

/** pyannote/segmentation-3.0 (MIT), ONNX export for transformers.js. */
export const SEGMENTATION_MODEL = 'onnx-community/pyannote-segmentation-3.0'
/** WeSpeaker ResNet34-LM speaker embeddings, VoxCeleb-trained (CC-BY-4.0), ONNX export. */
export const EMBEDDING_MODEL = 'onnx-community/wespeaker-voxceleb-resnet34-LM'
/** One-time download in MB (fp32 segmentation 6 MB + fp32 embeddings 26.5 MB). */
export const NEURAL_SIZE_MB_UI = 33
