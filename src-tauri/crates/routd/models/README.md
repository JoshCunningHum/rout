# Text models

`just models` downloads these. They aren't in git, and get built into `routd`.

| File | Job |
| --- | --- |
| `PP-OCRv6_det_tiny.onnx` | Finds where text is |
| `en_PP-OCRv5_rec_mobile.onnx` | Reads a line of English text |

They come from [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), converted to ONNX by
[RapidOCR](https://github.com/RapidAI/RapidOCR), and are licensed under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). The weights are copyright Baidu and/or the PaddleOCR
rights holders.
