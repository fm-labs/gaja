"""
RAG Pipeline using LlamaIndex + ChromaDB
-----------------------------------------
Ingest PDFs into a persistent Chroma vector store, then query them
with a conversational interface backed by any LlamaIndex-compatible LLM.

Usage:
    # 1. Ingest PDFs
    python rag_pipeline.py ingest --pdf-dir ./pdfs

    # 1b. … or ingest the parsed and tagged documents of gaja.db with their metadata
    python -m gaja.rag ingest-db [--type rechnung] [--tag steuer] [--force]

    # 2. Query (interactive REPL)
    python rag_pipeline.py query

    # 3. Single query
    python rag_pipeline.py query --question "What is the refund policy?"

Dependencies (see requirements.txt):
    pip install -r requirements.txt
"""

import argparse
import sys
from pathlib import Path

import chromadb
from chromadb.config import Settings
from llama_index.core import (
    Document as LIDocument,
    SimpleDirectoryReader,
    StorageContext,
    VectorStoreIndex,
    Settings as LlamaSettings,
)
from llama_index.core.node_parser import SentenceSplitter
from llama_index.core.postprocessor import SimilarityPostprocessor
from llama_index.embeddings.openai import OpenAIEmbedding
from llama_index.embeddings.ollama import OllamaEmbedding
from llama_index.embeddings.huggingface import HuggingFaceEmbedding
from llama_index.llms.openai import OpenAI
from llama_index.llms.ollama import Ollama
from llama_index.vector_stores.chroma import ChromaVectorStore

from gaja import dmsdb
from gaja.documents import Document

# ─── Configuration ────────────────────────────────────────────────────────────

CHROMA_PERSIST_DIR = "./data/chroma_db"   # Where ChromaDB stores data on disk
CHROMA_COLLECTION  = "pdf_rag"       # Collection name inside Chroma

CHUNK_SIZE    = 512   # Tokens per chunk
CHUNK_OVERLAP = 64    # Overlap between adjacent chunks

# LLM + embedding model (swap for local models — see comments below)
EMBED_MODEL = "text-embedding-3-small"   # OpenAI embedding model
LLM_MODEL   = "gpt-4o-mini"             # OpenAI chat model

SIMILARITY_TOP_K   = 5     # How many chunks to retrieve per query
SIMILARITY_CUTOFF  = 0.3   # Discard chunks below this score (0–1)

# ─── LlamaIndex Global Settings ───────────────────────────────────────────────

def configure_llama(api_key: str | None = None):
    """
    Set up the LLM and embedding model used throughout the pipeline.

    Swap for local models like so:
        from llama_index.llms.ollama import Ollama
        from llama_index.embeddings.ollama import OllamaEmbedding
        LlamaSettings.llm = Ollama(model="llama3", request_timeout=120)
        LlamaSettings.embed_model = OllamaEmbedding(model_name="nomic-embed-text")
    """
    import os
    if api_key:
        os.environ["OPENAI_API_KEY"] = api_key

    #LlamaSettings.llm = OpenAI(model=LLM_MODEL, temperature=0.1)
    #LlamaSettings.embed_model = OpenAIEmbedding(model=EMBED_MODEL)
    #LlamaSettings.llm = Ollama(model="llama3", request_timeout=120)
    #LlamaSettings.embed_model = OllamaEmbedding(model_name="nomic-embed-text")
    LlamaSettings.embed_model = OllamaEmbedding(model_name="bge-m3")
    LlamaSettings.llm = Ollama(model="qwen3:8b", temperature=0.1)
    #LlamaSettings.embed_model = HuggingFaceEmbedding(model_name="all-MiniLM-L6-v2")
    LlamaSettings.node_parser = SentenceSplitter(
        chunk_size=CHUNK_SIZE,
        chunk_overlap=CHUNK_OVERLAP,
    )


# ─── Chroma helpers ───────────────────────────────────────────────────────────

def get_chroma_collection(persist_dir: str = CHROMA_PERSIST_DIR):
    """Return (chroma_client, collection) — creates collection if absent."""
    client = chromadb.PersistentClient(
        path=persist_dir,
        settings=Settings(anonymized_telemetry=False),
    )
    collection = client.get_or_create_collection(
        name=CHROMA_COLLECTION,
        metadata={"hnsw:space": "cosine"},  # cosine similarity
    )
    return client, collection


def build_storage_context(collection) -> StorageContext:
    vector_store = ChromaVectorStore(chroma_collection=collection)
    return StorageContext.from_defaults(vector_store=vector_store)


# ─── Ingestion ────────────────────────────────────────────────────────────────

def ingest(pdf_dir: str, api_key: str | None = None) -> None:
    """
    Load all PDFs in pdf_dir, chunk them, embed, and persist to Chroma.
    Re-running adds only new documents (Chroma deduplicates by node id).
    """
    configure_llama(api_key)

    pdf_path = Path(pdf_dir)
    if not pdf_path.exists():
        print(f"[error] Directory not found: {pdf_dir}")
        sys.exit(1)

    pdf_files = list(pdf_path.glob("**/*.pdf"))
    if not pdf_files:
        print(f"[warn] No PDF files found in {pdf_dir}")
        sys.exit(1)

    print(f"[ingest] Found {len(pdf_files)} PDF(s) in '{pdf_dir}'")

    # Load documents (LlamaIndex uses pymupdf / pdfminer under the hood)
    documents = SimpleDirectoryReader(
        input_dir=str(pdf_path),
        recursive=True,
        required_exts=[".pdf"],
    ).load_data()

    print(f"[ingest] Loaded {len(documents)} document pages/sections")

    # Connect to Chroma
    _, collection = get_chroma_collection()
    storage_ctx = build_storage_context(collection)

    # Build index — this embeds every node and upserts into Chroma
    print("[ingest] Embedding and storing chunks (this may take a while)…")
    VectorStoreIndex.from_documents(
        documents,
        storage_context=storage_ctx,
        show_progress=True,
    )

    print(f"[ingest] Done. Collection now has {collection.count()} chunks.")


# ─── Ingestion from gaja.db ────────────────────────────────────────────────────

# metadata kept on the chunks (for filters, citations and change detection) but not embedded or sent to the LLM
NOT_EMBEDDED = ['dms_id', 'path', 'content_hash', 'updated_at']


def _flat_metadata(doc: Document) -> dict:
    """The document's metadata as flat scalars (Chroma takes only str/int/float/bool/None values).

    Tags are joined into one string ``tags`` (embedded, read by the LLM) and added as ``tag_<name>: True`` keys
    for exact filtering. Nested values (e.g. the tagging record) are left out."""
    meta = {
        'dms_id': doc.id,
        'name': doc.name,
        'path': doc.path,
        'content_hash': doc.content_hash or '',
        'updated_at': doc.updated_at or '',
        'type': doc.type or '',
        'tags': ', '.join(doc.tags),
    }
    for key, value in (doc.metadata or {}).items():
        if key == dmsdb.TAGGING or key in meta:
            continue
        if isinstance(value, (str, int, float, bool)):
            meta[key] = value
        elif isinstance(value, list) and all(isinstance(v, (str, int, float)) for v in value):
            meta[key] = ', '.join(str(v) for v in value)
    for tag in doc.tags:
        meta[f'tag_{tag}'] = True
    return meta


def _to_li_document(conn, doc: Document) -> LIDocument | None:
    """The LlamaIndex document of a gaja document: its longest extracted text and flat metadata; None without text."""
    assert doc.id is not None
    texts = [t.strip() for t in dmsdb.get_texts(conn, doc.id).values()]
    text = max(texts, key=len, default='')
    if not text:
        return None
    return LIDocument(
        id_=f'gaja-{doc.id}',  # the chunks' ref_doc_id: delete_ref_doc removes all chunks of the document
        text=text,
        metadata=_flat_metadata(doc),
        excluded_embed_metadata_keys=NOT_EMBEDDED,
        excluded_llm_metadata_keys=NOT_EMBEDDED,
    )


def ingest_db(type: str | None = None, tag: str | None = None, force: bool = False) -> None:
    """
    Embed the documents of gaja.db (status 'ok'; optionally of a type / with a tag) with their metadata into Chroma.
    A document already in the collection is skipped unless its file or its metadata changed (content_hash,
    updated_at) or ``force``; a changed one replaces its chunks.
    """
    configure_llama()
    conn = dmsdb.connect(create=False)
    _, collection = get_chroma_collection()
    index = VectorStoreIndex.from_vector_store(ChromaVectorStore(chroma_collection=collection))

    docs = dmsdb.list_documents(conn, status='ok', type=type, tag=tag, limit=None)
    print(f'[ingest-db] {len(docs)} document(s) in gaja.db')
    added = updated = skipped = empty = 0
    for doc in docs:
        ref_id = f'gaja-{doc.id}'
        existing = collection.get(where={'dms_id': doc.id}, limit=1, include=['metadatas'])
        if existing['metadatas']:
            old = existing['metadatas'][0]
            unchanged = old.get('content_hash') == (doc.content_hash or '') and old.get('updated_at') == (
                doc.updated_at or ''
            )
            if unchanged and not force:
                skipped += 1
                continue
            index.delete_ref_doc(ref_id, delete_from_docstore=True)
        li_doc = _to_li_document(conn, doc)
        if li_doc is None:
            empty += 1
            continue
        print(f'[ingest-db] {doc.path}')
        index.insert(li_doc)
        if existing['metadatas']:
            updated += 1
        else:
            added += 1

    print(
        f'[ingest-db] Done. {added} added, {updated} updated, {skipped} unchanged, {empty} without text; '
        f'collection now has {collection.count()} chunks.'
    )


# ─── Querying ─────────────────────────────────────────────────────────────────

def load_index(api_key: str | None = None) -> VectorStoreIndex:
    """Load an existing Chroma-backed index (no re-embedding)."""
    configure_llama(api_key)
    _, collection = get_chroma_collection()
    storage_ctx = build_storage_context(collection)
    return VectorStoreIndex.from_vector_store(
        vector_store=storage_ctx.vector_store,
    )


def build_query_engine(index: VectorStoreIndex):
    """
    Create a query engine with:
      - top-k retrieval
      - similarity score filtering
      - source citations in the response
    """
    return index.as_query_engine(
        similarity_top_k=SIMILARITY_TOP_K,
        node_postprocessors=[
            SimilarityPostprocessor(similarity_cutoff=SIMILARITY_CUTOFF)
        ],
        response_mode="compact",   # or "tree_summarize" for long answers
        verbose=False,
    )


def format_response(response) -> str:
    """Pretty-print answer + source citations."""
    lines = ["\n── Answer ──────────────────────────────────────────"]
    lines.append(str(response))

    if response.source_nodes:
        lines.append("\n── Sources ─────────────────────────────────────────")
        seen = set()
        for node in response.source_nodes:
            meta  = node.metadata
            score = node.score or 0.0
            if "dms_id" in meta:  # ingested from gaja.db (ingest-db): whole-document text, no pages
                key = ("gaja", meta["dms_id"])
                if key not in seen:
                    title = meta.get("title") or meta.get("name", "unknown")
                    lines.append(
                        f"  • {title}  [gaja #{meta['dms_id']}: {meta.get('path', '?')}]  (score: {score:.3f})"
                    )
                    seen.add(key)
                continue
            fname = meta.get("file_name", "unknown")
            page  = meta.get("page_label", meta.get("page_number", "?"))
            key   = (fname, page)
            if key not in seen:
                lines.append(f"  • {fname}  [page {page}]  (score: {score:.3f})")
                seen.add(key)

    lines.append("─" * 52)
    return "\n".join(lines)


def query_once(question: str, api_key: str | None = None) -> None:
    index  = load_index(api_key)
    engine = build_query_engine(index)
    resp   = engine.query(question)
    print(format_response(resp))


def query_repl(api_key: str | None = None) -> None:
    """Interactive question-answer loop."""
    print("\n[RAG] Interactive query mode — type 'exit' or Ctrl-C to quit\n")
    index  = load_index(api_key)
    engine = build_query_engine(index)

    while True:
        try:
            question = input("❯ ").strip()
        except (KeyboardInterrupt, EOFError):
            print("\nBye.")
            break

        if not question:
            continue
        if question.lower() in {"exit", "quit", "q"}:
            print("Bye.")
            break

        try:
            resp = engine.query(question)
            print(format_response(resp))
        except Exception as exc:
            print(f"[error] {exc}")


# ─── Conversational Chat Engine (optional) ────────────────────────────────────

def chat_repl(api_key: str | None = None) -> None:
    """
    Stateful chat interface — the engine remembers previous turns.
    Use instead of query_repl when follow-up questions need context.
    """
    print("\n[RAG] Chat mode — type 'exit' to quit\n")
    index  = load_index(api_key)
    engine = index.as_chat_engine(
        chat_mode="condense_plus_context",   # rewrites follow-up questions
        similarity_top_k=SIMILARITY_TOP_K,
        verbose=False,
    )

    while True:
        try:
            question = input("You: ").strip()
        except (KeyboardInterrupt, EOFError):
            print("\nBye.")
            break

        if not question or question.lower() in {"exit", "quit", "q"}:
            print("Bye.")
            break

        try:
            resp = engine.chat(question)
            print(f"\nAssistant: {resp.response}\n")
        except Exception as exc:
            print(f"[error] {exc}")


# ─── CLI ──────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="PDF RAG pipeline — LlamaIndex + Chroma")
    sub = parser.add_subparsers(dest="cmd", required=True)

    # ingest
    p_ingest = sub.add_parser("ingest", help="Embed PDFs into Chroma")
    p_ingest.add_argument("--pdf-dir", default="./pdfs", help="Folder containing PDFs")
    p_ingest.add_argument("--api-key", default=None, help="OpenAI API key (or set OPENAI_API_KEY)")

    # ingest-db
    p_ingest_db = sub.add_parser("ingest-db", help="Embed the documents of gaja.db with their metadata into Chroma")
    p_ingest_db.add_argument("--type", default=None, help="Only documents of this type (key)")
    p_ingest_db.add_argument("--tag", default=None, help="Only documents with this tag")
    p_ingest_db.add_argument("--force", action="store_true", help="Re-embed unchanged documents too")

    # query
    p_query = sub.add_parser("query", help="Query the index")
    p_query.add_argument("--question", "-q", default=None, help="One-shot question")
    p_query.add_argument("--chat", action="store_true", help="Use stateful chat mode")
    p_query.add_argument("--api-key", default=None)

    args = parser.parse_args()

    if args.cmd == "ingest":
        ingest(args.pdf_dir, api_key=args.api_key)

    elif args.cmd == "ingest-db":
        ingest_db(type=args.type, tag=args.tag, force=args.force)

    elif args.cmd == "query":
        if args.question:
            query_once(args.question, api_key=args.api_key)
        elif args.chat:
            chat_repl(api_key=args.api_key)
        else:
            query_repl(api_key=args.api_key)


if __name__ == "__main__":
    main()