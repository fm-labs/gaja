#!/usr/bin/env python3
"""
extract_pdf_text.py — Extract text from PDF files.

Supports text-based PDFs (via pdfplumber) and scanned PDFs (via OCR with pytesseract).

Usage:
    python extract_pdf_text.py input.pdf
    python extract_pdf_text.py input.pdf --output result.txt
    python extract_pdf_text.py input.pdf --pages 1 3 5
    python extract_pdf_text.py input.pdf --ocr          # force OCR mode
    python extract_pdf_text.py input.pdf --tables        # also extract tables
"""

import argparse
import sys
from pathlib import Path


def check_dependencies():
    """Check which extraction libraries are available."""
    available = {}
    try:
        import pdfplumber  # noqa: F401

        available["pdfplumber"] = True
    except ImportError:
        available["pdfplumber"] = False

    try:
        import pdf2image  # noqa: F401
        import pytesseract  # noqa: F401

        available["ocr"] = True
    except ImportError:
        available["ocr"] = False

    try:
        import pymupdf  # noqa: F401

        available["pymupdf"] = True
    except ImportError:
        available["pymupdf"] = False

    try:
        import pypdf  # noqa: F401

        available["pypdf"] = True
    except ImportError:
        available["pypdf"] = False

    return available


def is_scanned(pdf_path: str) -> bool:
    """Detect whether a PDF lacks a text layer (i.e., is scanned/image-only)."""
    import pdfplumber

    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages[:3]:  # sample the first 3 pages
            text = page.extract_text()
            if text and text.strip():
                return False
    return True


def extract_with_pdfplumber(pdf_path: str, pages: list[int] | None = None, extract_tables: bool = False) -> str:
    """Extract text (and optionally tables) using pdfplumber."""
    import pdfplumber

    output_parts = []

    with pdfplumber.open(pdf_path) as pdf:
        total = len(pdf.pages)
        page_indices = [p - 1 for p in pages] if pages else range(total)

        for i in page_indices:
            if i < 0 or i >= total:
                print(f"  Warning: page {i + 1} out of range (PDF has {total} pages), skipping.")
                continue

            page = pdf.pages[i]
            output_parts.append(f"\n{'=' * 60}")
            output_parts.append(f"  Page {i + 1} of {total}")
            output_parts.append(f"{'=' * 60}\n")

            text = page.extract_text()
            if text:
                output_parts.append(text)
            else:
                output_parts.append("[No text found on this page]")

            if extract_tables:
                tables = page.extract_tables()
                if tables:
                    output_parts.append("\n--- Tables ---")
                    for t_idx, table in enumerate(tables, 1):
                        output_parts.append(f"\nTable {t_idx}:")
                        for row in table:
                            cleaned = [cell or "" for cell in row]
                            output_parts.append("  | " + " | ".join(cleaned) + " |")

    return "\n".join(output_parts)


def extract_with_ocr(pdf_path: str, pages: list[int] | None = None) -> str:
    """
    Extract text from scanned PDFs using OCR (pytesseract + pdf2image).
    pip install pytesseract pdf2image
    brew install tesseract-ocr poppler
    """
    import pytesseract
    from pdf2image import convert_from_path

    print("  Using OCR mode (this may take a moment)...")
    output_parts = []

    # Convert PDF pages to images
    if pages:
        images = []
        for p in pages:
            imgs = convert_from_path(pdf_path, first_page=p, last_page=p, dpi=200)
            images.extend(imgs)
        page_numbers = pages
    else:
        images = convert_from_path(pdf_path, dpi=200)
        page_numbers = list(range(1, len(images) + 1))

    for page_num, image in zip(page_numbers, images, strict=False):
        output_parts.append(f"\n{'=' * 60}")
        output_parts.append(f"  Page {page_num} (OCR)")
        output_parts.append(f"{'=' * 60}\n")

        text = pytesseract.image_to_string(image)
        output_parts.append(text if text.strip() else "[OCR returned no text for this page]")

    return "\n".join(output_parts)


def extract_text(pdf_path: str, pages: list[int] | None, force_ocr: bool = False, extract_tables: bool = False) -> str:
    """Main extraction dispatcher."""
    available = check_dependencies()

    if not available["pdfplumber"] and not available["ocr"]:
        print("Error: No PDF libraries found.")
        print("Install one or both of:")
        print("  pip install pdfplumber")
        print("  pip install pytesseract pdf2image  (also needs tesseract-ocr system package)")
        raise Exception("Error: No PDF libraries found.")

    if force_ocr:
        if not available["ocr"]:
            print("Error: OCR mode requires pytesseract and pdf2image.")
            print("  pip install pytesseract pdf2image")
            print("  Also install tesseract-ocr: https://tesseract-ocr.github.io/tessdoc/Installation.html")
            raise Exception("Error: No PDF libraries found.")
        return extract_with_ocr(pdf_path, pages)

    if available["pdfplumber"]:
        scanned = is_scanned(pdf_path)
        if scanned:
            print("  Detected scanned/image PDF — no text layer found.")
            if available["ocr"]:
                print("  Falling back to OCR...")
                return extract_with_ocr(pdf_path, pages)
            else:
                print("  Warning: OCR not available (install pytesseract + pdf2image for scanned PDFs).")
                return "[This PDF appears to be scanned. Install pytesseract and pdf2image for OCR support.]"
        return extract_with_pdfplumber(pdf_path, pages, extract_tables)

    # pdfplumber not available, try OCR
    if available["ocr"]:
        return extract_with_ocr(pdf_path, pages)

    raise Exception("Error: No PDF libraries found.")


def main():
    parser = argparse.ArgumentParser(
        description="Extract text from PDF files.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("pdf", help="Path to the PDF file")
    parser.add_argument("--output", "-o", help="Save extracted text to this file (default: print to stdout)")
    parser.add_argument(
        "--pages",
        "-p",
        nargs="+",
        type=int,
        metavar="N",
        help="Extract only these page numbers (1-based), e.g. --pages 1 2 5",
    )
    parser.add_argument("--ocr", action="store_true", help="Force OCR mode (even if a text layer exists)")
    parser.add_argument("--tables", action="store_true", help="Also extract tables (pdfplumber mode only)")

    args = parser.parse_args()

    pdf_path = Path(args.pdf)
    if not pdf_path.exists():
        print(f"Error: File not found: {pdf_path}")
        sys.exit(1)
    if pdf_path.suffix.lower() != ".pdf":
        print(f"Warning: '{pdf_path.name}' does not have a .pdf extension.")

    print(f"Extracting text from: {pdf_path}")

    text = extract_text(str(pdf_path), args.pages, args.ocr, args.tables)

    if args.output:
        out_path = Path(args.output)
        out_path.write_text(text, encoding="utf-8")
        print(f"Saved to: {out_path}")
    else:
        print(text)


if __name__ == "__main__":
    main()
