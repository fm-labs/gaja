"""Seed document types for gaja.db: invoices, receipts, medical records, contracts …

A new database gets them when it is created (``dmsdb.connect``); the CLI adds the ones missing in an existing one.

The types have English keys (stored in ``documents.type``) and property names (stored in ``documents.metadata``),
German names and labels (shown in the UI). The document date, title and notes are fields of every document
(``dmsdb.BASE_FIELDS``), so the schemas don't repeat them.

    uv run gaja-seed              # create the missing types, keep existing ones
    uv run gaja-seed --update     # also replace name, description and schema of existing ones (same key)
"""

import argparse
import sqlite3
from pathlib import Path
from typing import Any

from gaja import dmsdb
from gaja.documents import DocumentType

CURRENCIES = ['EUR', 'CHF', 'USD']

# ------------------------------------------------------------------ property schemas


def text(title: str, **extra: Any) -> dict[str, Any]:
    return {'type': 'string', 'title': title, **extra}


def long_text(title: str) -> dict[str, Any]:
    return text(title, format='textarea')


def date(title: str, **extra: Any) -> dict[str, Any]:
    return text(title, format='date', **extra)


def choice(title: str, values: list[str]) -> dict[str, Any]:
    return text(title, enum=values)


def number(title: str, **extra: Any) -> dict[str, Any]:
    return {'type': 'number', 'title': title, **extra}


def amount(title: str) -> dict[str, Any]:
    return number(title, minimum=0)


def integer(title: str, **extra: Any) -> dict[str, Any]:
    return {'type': 'integer', 'title': title, **extra}


def flag(title: str, **extra: Any) -> dict[str, Any]:
    return {'type': 'boolean', 'title': title, **extra}


def schema(properties: dict[str, dict[str, Any]], required: list[str] | None = None) -> dict[str, Any]:
    """An object schema of the properties (in this order)"""
    return {'type': 'object', 'properties': properties, **({'required': required} if required else {})}


def doc_type(
    key: str, name: str, description: str, properties: dict[str, Any], required: list[str] | None = None
) -> DocumentType:
    return DocumentType(key=key, name=name, description=description, metadata_schema=schema(properties, required))


# a hint for the LLM of gaja-tag (not shown in the UI): the payment is recorded later, the invoice never states it
PAYMENT_HINT = {'x-llm-hint': 'never stated on the invoice (the payment is recorded later): always null'}

# ------------------------------------------------------------------ the types

DOCUMENT_TYPES: list[DocumentType] = [
    doc_type(
        'invoice',
        'Eingangsrechnung',
        'Erhaltene Rechnung eines Lieferanten; das Dokumentdatum ist das Rechnungsdatum.',
        {
            'vendor': text('Rechnungssteller'),
            'invoice_number': text('Rechnungsnummer'),
            'customer_number': text('Kundennummer'),
            'amount_net': amount('Nettobetrag'),
            'amount_gross': amount('Bruttobetrag'),
            'vat_rate': number('USt-Satz (%)', minimum=0, maximum=100),
            'currency': choice('Währung', CURRENCIES),
            'due_date': date('Fällig am'),
            'paid': flag('Bezahlt', **PAYMENT_HINT),
            'paid_on': date('Bezahlt am', **PAYMENT_HINT),
        },
        ['vendor'],
    ),
    doc_type(
        'invoice_out',
        'Ausgangsrechnung',
        'Gestellte Rechnung an einen Kunden; das Dokumentdatum ist das Rechnungsdatum.',
        {
            'customer': text('Kunde'),
            'invoice_number': text('Rechnungsnummer'),
            'customer_number': text('Kundennummer'),
            'amount_net': amount('Nettobetrag'),
            'amount_gross': amount('Bruttobetrag'),
            'vat_rate': number('USt-Satz (%)', minimum=0, maximum=100),
            'currency': choice('Währung', CURRENCIES),
            'due_date': date('Fällig am'),
            'paid': flag('Bezahlt', **PAYMENT_HINT),
            'paid_on': date('Zahlungseingang am', **PAYMENT_HINT),
        },
        ['customer', 'invoice_number'],
    ),
    doc_type(
        'receipt',
        'Beleg',
        'Kassenbon, Quittung oder Zahlungsbestätigung.',
        {
            'merchant': text('Händler'),
            'amount': amount('Betrag'),
            'currency': choice('Währung', CURRENCIES),
            'payment_method': choice('Zahlungsart', ['Bar', 'Karte', 'Überweisung', 'Sonstige']),
            'purpose': text('Zweck'),
            'deductible': flag('Steuerlich absetzbar'),
        },
        ['merchant'],
    ),
    doc_type(
        'medical_record',
        'Medizinischer Befund',
        'Befund, Arztbrief, Rezept, Laborwerte oder Impfnachweis.',
        {
            'patient': text('Patient'),
            'record_kind': choice(
                'Art', ['Befund', 'Arztbrief', 'Laborbefund', 'Rezept', 'Überweisung', 'Impfnachweis', 'Sonstiges']
            ),
            'physician': text('Arzt / Ärztin'),
            'facility': text('Praxis / Krankenhaus'),
            'specialty': text('Fachrichtung'),
            'diagnosis': long_text('Diagnose'),
            'follow_up': date('Kontrolltermin'),
        },
        ['patient'],
    ),
    doc_type(
        'offer',
        'Angebot',
        'Angebot oder Kostenvoranschlag.',
        {
            'vendor': text('Anbieter'),
            'offer_number': text('Angebotsnummer'),
            'amount_net': amount('Nettobetrag'),
            'amount_gross': amount('Bruttobetrag'),
            'currency': choice('Währung', CURRENCIES),
            'valid_until': date('Gültig bis'),
            'accepted': flag('Angenommen'),
        },
        ['vendor'],
    ),
    doc_type(
        'contract',
        'Vertrag',
        'Vertrag oder Vereinbarung, mit Laufzeit und Kündigung.',
        {
            'party': text('Vertragspartner'),
            'contract_number': text('Vertragsnummer'),
            'subject': text('Gegenstand'),
            'start_date': date('Beginn'),
            'end_date': date('Ende'),
            'notice_period': text('Kündigungsfrist', description='z. B. 3 Monate zum Quartalsende'),
            'auto_renewal': flag('Verlängert sich automatisch'),
            'amount': amount('Betrag'),
            'payment_interval': choice('Zahlungsintervall', ['einmalig', 'monatlich', 'quartalsweise', 'jährlich']),
        },
        ['party'],
    ),
    doc_type(
        'insurance_policy',
        'Versicherungspolizze',
        'Polizze, Nachtrag oder Prämienvorschreibung einer Versicherung.',
        {
            'insurer': text('Versicherer'),
            'policy_number': text('Polizzennummer'),
            'insurance_kind': choice(
                'Sparte',
                [
                    'Haushalt',
                    'Eigenheim',
                    'Haftpflicht',
                    'Kfz',
                    'Kranken',
                    'Unfall',
                    'Leben',
                    'Rechtsschutz',
                    'Betrieb',
                    'Sonstige',
                ],
            ),
            'insured': text('Versichert'),
            'premium': amount('Prämie'),
            'payment_interval': choice('Zahlungsintervall', ['monatlich', 'quartalsweise', 'halbjährlich', 'jährlich']),
            'start_date': date('Beginn'),
            'end_date': date('Ende'),
        },
        ['insurer'],
    ),
    doc_type(
        'tax_document',
        'Steuerbescheid',
        'Bescheid oder Schreiben des Finanzamts.',
        {
            'tax_office': text('Finanzamt'),
            'tax_number': text('Steuernummer'),
            'tax_kind': choice(
                'Steuerart', ['Einkommensteuer', 'Umsatzsteuer', 'Körperschaftsteuer', 'Grundsteuer', 'Sonstige']
            ),
            'tax_year': integer('Veranlagungsjahr', minimum=1900, maximum=2100),
            'amount': number('Nachzahlung (+) / Gutschrift (−)'),
            'due_date': date('Fällig am'),
            'appeal_until': date('Beschwerde bis'),
        },
        ['tax_office'],
    ),
    doc_type(
        'payslip',
        'Lohnzettel',
        'Gehalts- oder Lohnabrechnung.',
        {
            'employer': text('Arbeitgeber'),
            'employee': text('Arbeitnehmer'),
            'period': text('Abrechnungsmonat', pattern=r'^\d{4}-\d{2}$', description='JJJJ-MM'),
            'gross': amount('Brutto'),
            'net': amount('Netto'),
        },
        ['employer'],
    ),
    doc_type(
        'bank_statement',
        'Kontoauszug',
        'Konto- oder Depotauszug.',
        {
            'bank': text('Bank'),
            'iban': text('IBAN'),
            'statement_number': text('Auszugsnummer'),
            'period_from': date('Zeitraum von'),
            'period_to': date('Zeitraum bis'),
            'balance': number('Kontostand'),
        },
        ['bank'],
    ),
    doc_type(
        'delivery_note',
        'Lieferschein',
        'Lieferschein oder Übernahmebestätigung.',
        {
            'supplier': text('Lieferant'),
            'delivery_note_number': text('Lieferscheinnummer'),
            'order_number': text('Bestellnummer'),
            'delivery_address': text('Lieferadresse'),
            'complete': flag('Vollständig geliefert'),
        },
        ['supplier'],
    ),
    doc_type(
        'plan',
        'Plan',
        'Bau-, Einreich- oder Ausführungsplan.',
        {
            'project': text('Projekt'),
            'plan_number': text('Plannummer'),
            'revision': text('Index / Revision'),
            'plan_kind': choice(
                'Planart', ['Einreichplan', 'Polierplan', 'Ausführungsplan', 'Detailplan', 'Bestandsplan', 'Sonstiger']
            ),
            'scale': text('Maßstab', description='z. B. 1:50'),
            'author': text('Planverfasser'),
        },
    ),
    doc_type(
        'warranty',
        'Garantie',
        'Garantieschein oder Kaufnachweis mit Gewährleistung.',
        {
            'product': text('Produkt'),
            'vendor': text('Verkäufer / Hersteller'),
            'serial_number': text('Seriennummer'),
            'warranty_until': date('Garantie bis'),
        },
        ['product'],
    ),
    doc_type(
        'letter',
        'Schreiben',
        'Brief oder sonstige Korrespondenz.',
        {
            'sender': text('Absender'),
            'recipient': text('Empfänger'),
            'subject': text('Betreff'),
            'reference': text('Zeichen / Aktenzahl'),
            'reply_until': date('Antwort bis'),
        },
    ),
    doc_type(
        'certificate',
        'Urkunde / Nachweis',
        'Urkunde, Zeugnis, Zertifikat oder amtlicher Nachweis.',
        {
            'holder': text('Inhaber'),
            'issuer': text('Aussteller'),
            'certificate_kind': text('Art', description='z. B. Meldezettel, Staatsbürgerschaftsnachweis'),
            'number': text('Nummer'),
            'valid_until': date('Gültig bis'),
        },
        ['holder'],
    ),
]


def seed_types(conn: sqlite3.Connection, *, update: bool = False) -> tuple[list[str], list[str]]:
    """Create the document types whose key is missing; ``update``: also replace the existing ones (by key).
    Returns the keys (created, updated)."""
    created: list[str] = []
    updated: list[str] = []
    for t in DOCUMENT_TYPES:
        existing = dmsdb.find_type(conn, t.key)
        if existing is None:
            dmsdb.create_type(conn, t)
            created.append(t.key)
        elif update and existing.id is not None:
            dmsdb.update_type(conn, existing.id, t)
            updated.append(t.key)
    return created, updated


def main() -> None:
    parser = argparse.ArgumentParser(description='Create the seed document types in gaja.db')
    parser.add_argument('--db', type=Path, default=dmsdb.DB_FILE, help=f'database file (default: {dmsdb.DB_FILE})')
    parser.add_argument('--update', action='store_true', help='also replace existing types of the same key')
    args = parser.parse_args()
    conn = dmsdb.connect(args.db, seed=False)  # a new database: report the types as created here
    try:
        created, updated = seed_types(conn, update=args.update)
    finally:
        conn.close()
    skipped = len(DOCUMENT_TYPES) - len(created) - len(updated)
    print(f'{len(created)} created, {len(updated)} updated, {skipped} kept ({args.db})')
    for key in created:
        print(f'  + {key}')
    for key in updated:
        print(f'  ~ {key}')


if __name__ == '__main__':
    main()
