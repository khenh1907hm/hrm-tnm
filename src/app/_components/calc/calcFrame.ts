import { calcToolSrc, type CalcTool } from "../../../modules/calc-docs/calcDocs";

/**
 * Khung sandbox có origin rỗng nên trình duyệt có thể chặn nó tự tải CSS, JS, font. Trang web tải sẵn rồi nhúng thẳng:
 * CSS và cầu nối ghép vào HTML (srcdoc), font gửi qua postMessage.
 */
async function text(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Không tải được ${url} (${response.status}).`);
  return response.text();
}
export async function calcToolHtml(tool: CalcTool): Promise<string> {
  const [html, css, js] = await Promise.all([text(calcToolSrc(tool)), text("/tools/calc/embed.css"), text("/tools/calc/embed.js")]);
  return html
    .replace('<link rel="stylesheet" href="/tools/calc/embed.css">', () => `<style>${css}</style>`)
    .replace('<script src="/tools/calc/embed.js"></script>', () => `<script>${js}</script>`);
}
const FONTS = [["400", "/fonts/BeVietnamPro-Regular.ttf"], ["600", "/fonts/Be_Vietnam_Pro/BeVietnamPro-SemiBold.ttf"], ["700", "/fonts/BeVietnamPro-Bold.ttf"]] as const;
export const calcFonts = () => Promise.all(FONTS.map(async ([weight, url]) => ({ weight, data: await (await fetch(url)).arrayBuffer() })));
