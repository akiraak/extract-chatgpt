require('dotenv').config();
const puppeteer = require('puppeteer');
const { JSDOM } = require('jsdom');
const OpenAI = require('openai');

// ==========================================
// 設定 (Configuration)
// ==========================================
const CONFIG = {
  OPENAI_MODEL: "gpt-5-mini",
  SYSTEM_PROMPT: `You are an expert web scraper.
Extract the "article title (title)", "article content (content)", and "site domain (domain)" from the provided HTML text and return them in JSON format.

Strict Extraction Rules:
1. Extract ONLY the content of the FIRST / PRIMARY article found in the HTML.
2. If the HTML contains multiple articles (e.g., infinite scroll, "next story"), STOP extraction immediately after the first article concludes.
3. Do not include any text from subsequent articles, "Related News", or "Recommended for you" sections.
4. Exclude advertisements, navigation menus, author bios, and social media buttons.`,
  USER_AGENT: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  TIMEOUT_MS: 30000,
  REMOVE_SELECTORS: 'script, style, noscript, iframe, svg, form, footer, nav, header, aside',
  MAX_HTML_LENGTH: 30000,
};

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ==========================================
// 内部関数
// ==========================================

function cleanHtml(rawHtml) {
  const dom = new JSDOM(rawHtml);
  const doc = dom.window.document;
  const elements = doc.querySelectorAll(CONFIG.REMOVE_SELECTORS);
  elements.forEach(el => el.remove());
  return doc.body.innerHTML.replace(/\s+/g, ' ').trim();
}

/**
 * 記事抽出のメイン関数
 * @param {string} url - 対象のURL
 * @returns {Promise<Object>} - { title, content, domain } を含むオブジェクト
 */
async function extract(url) {
  let browser;
  try {
    // ログはすべて console.error (標準エラー) に出すことで、
    // パイプライン処理などでJSONデータと混ざらないようにする
    console.error(`[Browser] Launching...`);
    
    browser = await puppeteer.launch({ headless: "new", args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setUserAgent(CONFIG.USER_AGENT);

    console.error(`[Browser] Fetching: ${url}...`);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: CONFIG.TIMEOUT_MS });

    const rawHtml = await page.content();
    console.error('[Process] Cleaning HTML...');
    const cleanedHtml = cleanHtml(rawHtml);
    const truncatedHtml = cleanedHtml.substring(0, CONFIG.MAX_HTML_LENGTH); 

    console.error(`[AI] Asking OpenAI (${CONFIG.OPENAI_MODEL})...`);
    
    const completion = await openai.chat.completions.create({
      model: CONFIG.OPENAI_MODEL,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: CONFIG.SYSTEM_PROMPT },
        { role: "user", content: `HTML: ${truncatedHtml}` }
      ],
    });

    const result = JSON.parse(completion.choices[0].message.content);
    
    // URL情報も結果に追加しておくと便利
    result.url = url; 

    return result;

  } catch (error) {
    // エラーも呼び出し元に投げる
    throw error;
  } finally {
    if (browser) await browser.close();
  }
}

// ==========================================
// 実行判定 (ハイブリッド処理)
// ==========================================

// このファイルが直接実行された場合 (node extract.js ...)
if (require.main === module) {
  (async () => {
    const targetUrl = process.argv[2];
    if (!targetUrl) {
      console.error('Usage: node extract.js <URL>');
      process.exit(1);
    }

    try {
      const result = await extract(targetUrl);
      
      // ★ここ重要: 最終結果のJSONだけを 標準出力(stdout) に出す
      console.log(JSON.stringify(result, null, 2));
      
    } catch (err) {
      console.error('Failed:', err.message);
      process.exit(1);
    }
  })();
}

// 他のファイルから require された場合
module.exports = { extract };