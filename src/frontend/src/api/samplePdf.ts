/**
 * Generates a lightweight, 100% spec-valid multi-page PDF 1.4 binary in memory
 * for Mock Mode (`VITE_USE_MOCK=1`) so `PdfCitationViewer` renders authentic
 * pages via `pdfjs-dist` with pixel-aligned normalized `bbox` highlights.
 */

interface PdfLine {
  x: number; // points from left (page width = 595)
  y: number; // points from bottom (page height = 842)
  size: number;
  bold?: boolean;
  text: string;
}

function escapePdfText(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPageStream(lines: PdfLine[]): string {
  const cmds: string[] = [];
  // Subtle header divider line
  cmds.push('0.88 0.90 0.94 RG 0.7 w 54 786 m 541 786 l S');
  // Subtle footer divider line
  cmds.push('0.88 0.90 0.94 RG 0.5 w 54 52 m 541 52 l S');

  for (const line of lines) {
    const font = line.bold ? '/F2' : '/F1';
    cmds.push('BT');
    cmds.push(`${font} ${line.size} Tf`);
    cmds.push('0.12 0.16 0.23 rg');
    cmds.push(`1 0 0 1 ${line.x} ${line.y} Tm`);
    cmds.push(`(${escapePdfText(line.text)}) Tj`);
    cmds.push('ET');
  }
  return cmds.join('\n');
}

export function generateSamplePdfBytes(docType: 'architecture' | 'attention'): Uint8Array<ArrayBuffer> {
  const pages: PdfLine[][] =
    docType === 'architecture'
      ? [
          [
            { x: 54, y: 798, size: 9, text: 'INTERNAL ARCHITECTURE SPECIFICATION  |  v2.4' },
            { x: 54, y: 735, size: 22, bold: true, text: 'Distributed Gateway High-Availability' },
            { x: 54, y: 708, size: 22, bold: true, text: 'Architecture & Failover Design' },
            { x: 54, y: 672, size: 11, text: 'Section 1. Executive Overview & Scope' },
            {
              x: 54,
              y: 644,
              size: 10.5,
              text: 'This document defines the active-active gateway topology, failover SLA',
            },
            {
              x: 54,
              y: 626,
              size: 10.5,
              text: 'targets, token budget isolation, and strict grounding audit pipeline for',
            },
            {
              x: 54,
              y: 608,
              size: 10.5,
              text: 'mission-critical local-first enterprise knowledge deployments.',
            },
            { x: 54, y: 560, size: 12, bold: true, text: '1.1 Architectural Principles' },
            {
              x: 54,
              y: 536,
              size: 10.5,
              text: '- Zero single point of failure across edge routing and control plane.',
            },
            {
              x: 54,
              y: 518,
              size: 10.5,
              text: '- Deterministic source provenance anchored by normalized page coordinates.',
            },
            {
              x: 54,
              y: 500,
              size: 10.5,
              text: '- Local-first WAL SQLite storage with atomic write replacement.',
            },
            { x: 54, y: 34, size: 9, text: 'Page 1 of 4  -  System Architecture Spec' },
          ],
          [
            { x: 54, y: 798, size: 9, text: 'SECTION 2  |  TRAFFIC & TOPOLOGY' },
            { x: 54, y: 745, size: 15, bold: true, text: '2.1 Multi-Zone Control Plane' },
            {
              x: 54,
              y: 716,
              size: 10.5,
              text: 'Control-plane nodes operate across two intra-city availability zones',
            },
            {
              x: 54,
              y: 698,
              size: 10.5,
              text: 'with synchronous Raft metadata consensus and automated health probes.',
            },
            { x: 54, y: 645, size: 13, bold: true, text: '2.2 Circuit Breaking & Backpressure' },
            {
              x: 54,
              y: 618,
              size: 10.5,
              text: 'Upstream LLM provider calls enforce exponential backoff with jitter',
            },
            {
              x: 54,
              y: 600,
              size: 10.5,
              text: 'and cap concurrent SSE streams to prevent tail-latency amplification.',
            },
            { x: 54, y: 34, size: 9, text: 'Page 2 of 4  -  System Architecture Spec' },
          ],
          [
            { x: 54, y: 798, size: 9, text: 'SECTION 2.3  |  HIGH AVAILABILITY SLA' },
            { x: 54, y: 745, size: 15, bold: true, text: '2.3 High-Availability Metrics & Failover' },
            {
              x: 54,
              y: 705,
              size: 11,
              bold: true,
              text: '[S1-P3-B1] Core Gateway SLA & Recovery Targets:',
            },
            {
              x: 54,
              y: 682,
              size: 10.5,
              text: 'The core gateway cluster MUST guarantee annual SLA >= 99.95% with',
            },
            {
              x: 54,
              y: 664,
              size: 10.5,
              text: 'Recovery Time Objective (RTO) <= 30 seconds and Recovery Point',
            },
            {
              x: 54,
              y: 646,
              size: 10.5,
              text: 'Objective (RPO) = 0 for committed metadata writes via sync replication.',
            },
            {
              x: 54,
              y: 590,
              size: 11,
              bold: true,
              text: '[S1-P3-B2] Health Probe & Automatic Traffic Drain:',
            },
            {
              x: 54,
              y: 566,
              size: 10.5,
              text: 'Three consecutive 500ms heartbeat failures isolate an unhealthy node',
            },
            {
              x: 54,
              y: 548,
              size: 10.5,
              text: 'and shift 100% of ingress traffic to the standby zone within 12 seconds.',
            },
            { x: 54, y: 34, size: 9, text: 'Page 3 of 4  -  System Architecture Spec' },
          ],
          [
            { x: 54, y: 798, size: 9, text: 'SECTION 3  |  SECURITY & OBSERVABILITY' },
            { x: 54, y: 745, size: 15, bold: true, text: '3.1 Credential Vault & Local Isolation' },
            {
              x: 54,
              y: 705,
              size: 11,
              bold: true,
              text: '[S1-P4-B1] Zero Plaintext Key Policy:',
            },
            {
              x: 54,
              y: 682,
              size: 10.5,
              text: 'All provider API keys are delegated exclusively to Windows Credential',
            },
            {
              x: 54,
              y: 664,
              size: 10.5,
              text: 'Manager via OS keyring APIs. REST GET endpoints expose only masked',
            },
            {
              x: 54,
              y: 646,
              size: 10.5,
              text: 'last-4 suffixes and never transmit plaintext secrets back to WebView.',
            },
            {
              x: 54,
              y: 580,
              size: 10.5,
              text: 'End of specification excerpt. Cross-reference: Cost Assessment DOCX.',
            },
            { x: 54, y: 34, size: 9, text: 'Page 4 of 4  -  System Architecture Spec' },
          ],
        ]
      : [
          [
            { x: 54, y: 798, size: 9, text: 'RESEARCH PAPER EXCERPT  |  TRANSFORMER' },
            { x: 54, y: 738, size: 22, bold: true, text: 'Attention Is All You Need' },
            {
              x: 54,
              y: 700,
              size: 10.5,
              text: 'A sequence transduction architecture based solely on attention mechanisms,',
            },
            {
              x: 54,
              y: 682,
              size: 10.5,
              text: 'dispensing with recurrence and convolutions entirely for parallel training.',
            },
            { x: 54, y: 34, size: 9, text: 'Page 1 of 3  -  Attention Paper' },
          ],
          [
            { x: 54, y: 798, size: 9, text: 'SECTION 3.2  |  ATTENTION' },
            { x: 54, y: 745, size: 15, bold: true, text: '3.2.1 Scaled Dot-Product Attention' },
            {
              x: 54,
              y: 702,
              size: 10.5,
              text: 'We compute the dot products of the query with all keys, divide each by',
            },
            {
              x: 54,
              y: 684,
              size: 10.5,
              text: 'sqrt(d_k), and apply a softmax function to obtain weights on the values.',
            },
            {
              x: 54,
              y: 640,
              size: 10.5,
              text: 'For large values of d_k, the dot products grow large in magnitude, pushing',
            },
            {
              x: 54,
              y: 622,
              size: 10.5,
              text: 'the softmax function into regions where it has extremely small gradients.',
            },
            { x: 54, y: 34, size: 9, text: 'Page 2 of 3  -  Attention Paper' },
          ],
          [
            { x: 54, y: 798, size: 9, text: 'SECTION 3.2.2  |  MULTI-HEAD ATTENTION' },
            { x: 54, y: 745, size: 15, bold: true, text: '3.2.2 Multi-Head Attention' },
            {
              x: 54,
              y: 702,
              size: 10.5,
              text: 'Multi-head attention allows the model to jointly attend to information from',
            },
            {
              x: 54,
              y: 684,
              size: 10.5,
              text: 'different representation subspaces at different positions simultaneously.',
            },
            { x: 54, y: 34, size: 9, text: 'Page 3 of 3  -  Attention Paper' },
          ],
        ];

  const encoder = new TextEncoder();
  const objects: string[] = [];

  // 1: Catalog, 2: Pages, 3: Font Regular, 4: Font Bold
  // Then for each page i: (5 + 2*i) = Page obj, (6 + 2*i) = Content stream obj
  const pageObjNums: number[] = [];
  for (let i = 0; i < pages.length; i++) {
    pageObjNums.push(5 + i * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  pages.forEach((lines, idx) => {
    const pageNum = 5 + idx * 2;
    const contentNum = pageNum + 1;
    const stream = buildPageStream(lines);
    const streamLen = encoder.encode(stream).length;
    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentNum} 0 obj\n<< /Length ${streamLen} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  });

  const header = '%PDF-1.4\n';
  const offsets: number[] = [0];
  let body = header;
  for (const obj of objects) {
    offsets.push(encoder.encode(body).length);
    body += obj;
  }

  const xrefOffset = encoder.encode(body).length;
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const encoded = encoder.encode(body + xref + trailer);
  const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  out.set(encoded);
  return out;
}

const blobUrlCache = new Map<string, string>();

export function getMockPdfUrl(docType: 'architecture' | 'attention'): string {
  const existing = blobUrlCache.get(docType);
  if (existing) return existing;
  const bytes = generateSamplePdfBytes(docType);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(docType, url);
  return url;
}
