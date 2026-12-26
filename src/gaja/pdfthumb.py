import os.path


def generate_pdf_thumbnail_with_pdfium(pdf_path: str, output_path: str = "thumbnail.webp", size: int = 400) -> None:
    import pypdfium2 as pdfium
    with pdfium.PdfDocument(pdf_path) as pdf:
        page = pdf[0]

        bitmap = page.render(
            scale=size / page.get_width()
        )
        bitmap.to_pil().save(
            output_path,
            quality=85,
        )


def generate_pdf_thumbnail_with_mupdf(pdf_path: str, output_path: str = "thumbnail.png", size: int = 400,
                                      page_index: int = 0) -> None:
    import pymupdf
    with pymupdf.open(pdf_path) as doc:
        page = doc[page_index]
        scale = size / page.rect.width

        pix = page.get_pixmap(
            matrix=pymupdf.Matrix(scale, scale),
            alpha=False,
        )
        pix.save(output_path)


def generate_pdf_thumbnails_with_mupdf(pdf_path: str, output_path: str = "thumbnail.png", width: int = 400):
    import pymupdf

    output, ext = os.path.splitext(output_path)
    if ext != ".png":
        raise Exception("Invalid output extension")

    with pymupdf.open(pdf_path) as doc:
        for index, page in enumerate(doc):
            scale = width / page.rect.width

            pix = page.get_pixmap(
                matrix=pymupdf.Matrix(scale, scale),
                alpha=False,
            )
            pix.save(f"{output}.{index + 1:04d}{ext}")

# WebP
# from io import BytesIO
# import pymupdf
# from PIL import Image
#
# def generate_pdf_thumbnail(
#     pdf_bytes: bytes,
#     width: int = 400,
#     quality: int = 85,
#     page_index: int = 0,
# ) -> bytes:
#     with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
#         page = doc[page_index]
#         scale = width / page.rect.width
#
#         pix = page.get_pixmap(
#             matrix=pymupdf.Matrix(scale, scale),
#             alpha=False,
#             colorspace=pymupdf.csRGB,
#         )
#
#         image = Image.frombytes(
#             "RGB",
#             (pix.width, pix.height),
#             pix.samples,
#         )
#
#         buffer = BytesIO()
#         image.save(buffer, format="WEBP", quality=quality)
#
#         return buffer.getvalue()
