import { formatMinor } from '../../shared/index.ts';
import type { ReceiptMaker } from '../application/ports.ts';

/** A one-page PDF receipt, written by hand: one font, one column of text. */
export function plainPdfReceipts(): ReceiptMaker {
  return {
    pdf(order) {
      const rows = [
        `Corner Bakery - order ${order.number}`,
        `Pick up on ${order.pickupOn}`,
        ...order.lines.map((line) => `${line.quantity} x ${line.name}  ${formatMinor(line.quantity * line.priceMinor)}`),
        `Total ${formatMinor(order.totalMinor)}`,
      ];
      const text = rows.map((row, i) => `BT /F1 11 Tf 56 ${780 - i * 16} Td (${row.replace(/[()\\]/g, '')}) Tj ET`).join('\n');
      const body = [
        '%PDF-1.4',
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
        `4 0 obj << /Length ${text.length} >> stream\n${text}\nendstream endobj`,
        '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
        'trailer << /Root 1 0 R >>',
        '%%EOF',
      ].join('\n');
      return new TextEncoder().encode(body);
    },
  };
}
