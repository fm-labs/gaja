# brew install tesseract
# uv add pymupdf pytesseract pillow

import io
import sys

from pypdf import PdfReader


def pymupdf_extract_ocr(pdf_path, dpi=300):
    # OCR only: imported here, so the text extraction doesn't need them
    import pymupdf
    import pytesseract
    from PIL import Image

    doc = pymupdf.open(pdf_path)
    texts = []
    for page_num, page in enumerate(doc):
        # Render page to a pixmap at the given DPI
        pix = page.get_pixmap(dpi=dpi)
        img = Image.open(io.BytesIO(pix.tobytes("png")))

        text = pytesseract.image_to_string(img)
        print(f"--- page {page_num + 1} ---")
        print(text.strip() or "(no text found)")
        print()
        texts.append(text.strip() or "")
    print("\n".join(texts))

    outfile = pdf_path.replace(".pdf", "_ocr.txt")
    print(f"Saving {outfile}")
    with open(outfile, "w") as f:
        f.write("\n".join(texts))


def extract_text_with_pdfreader(pdf_path):
    reader = PdfReader(pdf_path)
    text = []
    for page in reader.pages:
        text.append(page.extract_text() or "")
    return "\n".join(text)


def extract_images_with_pdfreader(pdf_path):
    reader = PdfReader(pdf_path)
    count = 0
    for page_num, page in enumerate(reader.pages):
        for image in page.images:
            if image.data is None:
                continue
            out_name = f"data/page{page_num + 1}_{image.name}"
            with open(out_name, "wb") as f:
                f.write(image.data)
            count += 1
            print(f"Saved {out_name}")
    print(f"Extracted {count} image(s).")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: python extract_text.py <path_to_pdf>")
        sys.exit(1)

    # print(extract_text(sys.argv[1]))
    # print(extract_images(sys.argv[1]))
    pymupdf_extract_ocr(sys.argv[1])
