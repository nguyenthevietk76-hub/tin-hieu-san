/** Đọc PDF ngay trên trình duyệt (pdf.js); tệp không rời khỏi máy người dùng. */
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfRead {
  pages: string[];
  nPages: number;
  creationDate: string | null; // yyyy-mm-dd từ siêu dữ liệu PDF (nếu có)
  title: string | null;
  quality: PageQuality[];
  doc: pdfjs.PDFDocumentProxy;
}

export type PageQuality = "ok" | "empty" | "garbled";

const VN_COMMON = /\b(và|của|công ty|năm|các|được|trong|cho|với|doanh|tài chính|cổ phần|hoạt động)\b/giu;

/** Trang có lớp chữ hợp lệ? Trống (ảnh scan) hoặc chữ lỗi mã (font cũ VNI/TCVN3, OCR hỏng) thì cần OCR. */
export function pageQuality(t: string): PageQuality {
  const s = t.replace(/\s+/g, " ").trim();
  if (s.length < 40) return "empty";
  const letters = (s.match(/\p{L}/gu) || []).length;
  const words = s.split(" ").length;
  const vn = (s.match(VN_COMMON) || []).length;
  const odd = (s.match(/[^\p{L}\p{N}\s.,;:!?%()\-–"'“”/&+*=<>@#…\[\]]/gu) || []).length;
  if (letters / s.length < 0.45 || odd / s.length > 0.08 || (words > 60 && vn / words < 0.02)) return "garbled";
  return "ok";
}

function pdfDate(s: unknown): string | null {
  const m = /^D?:?(\d{4})(\d{2})(\d{2})/.exec(String(s ?? ""));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export async function readPdf(file: File, onProgress?: (done: number, total: number) => void): Promise<PdfRead> {
  const buf = await file.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  const n = doc.numPages;
  const pages: string[] = [];
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    // Ghép mảnh chữ theo vị trí: nhiều PDF cắt một từ thành nhiều mảnh ("Nh" + "ự" + "a"), nên chỉ thêm dấu cách
    // khi giữa hai mảnh có khoảng trống thật, và xuống dòng khi tọa độ dọc đổi.
    let out = "";
    let lastY: number | null = null;
    let lastEnd: number | null = null;
    for (const it of tc.items) {
      if (!("str" in it)) continue;
      const [a, b, , , x, y] = it.transform;
      const h = Math.max(1, Math.hypot(a, b) || it.height || 10);
      if (it.str) {
        if (lastY != null && Math.abs(y - lastY) > Math.max(2, h * 0.5)) {
          if (!out.endsWith("\n")) out += "\n";
        } else if (lastEnd != null && x - lastEnd > h * 0.18 && !/\s$/.test(out) && !/^\s/.test(it.str)) {
          out += " ";
        }
        out += it.str;
        lastY = y;
        lastEnd = x + it.width;
      }
      if (it.hasEOL && !out.endsWith("\n")) out += "\n";
    }
    pages.push(out.replace(/[ \t]+\n/g, "\n").replace(/ {2,}/g, " ").trim().normalize("NFC"));
    page.cleanup();
    onProgress?.(i, n);
  }
  let creationDate: string | null = null;
  let title: string | null = null;
  try {
    const md = await doc.getMetadata();
    const info = md.info as Record<string, unknown>;
    creationDate = pdfDate(info?.CreationDate) ?? pdfDate(info?.ModDate);
    title = typeof info?.Title === "string" && info.Title.trim() ? info.Title.trim() : null;
  } catch {
    /* không có siêu dữ liệu */
  }
  return { pages, nPages: n, creationDate, title, quality: pages.map(pageQuality), doc };
}

/** OCR tiếng Việt các trang chỉ định (tesseract.js; chỉ tải bộ nhận dạng, không gửi trang đi đâu). */
export async function ocrPages(
  doc: pdfjs.PDFDocumentProxy,
  which: number[],
  onProgress: (done: number, total: number) => void,
  cancelled: () => boolean,
): Promise<Map<number, string>> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("vie");
  const out = new Map<number, string>();
  try {
    let k = 0;
    for (const idx of which) {
      if (cancelled()) break;
      const page = await doc.getPage(idx + 1);
      const vp = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      await page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
      const r = await worker.recognize(canvas);
      out.set(idx, (r.data.text || "").normalize("NFC").trim());
      page.cleanup();
      onProgress(++k, which.length);
    }
  } finally {
    await worker.terminate();
  }
  return out;
}
