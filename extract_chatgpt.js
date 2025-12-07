#!/usr/bin/env node

require('dotenv').config();
const puppeteer = require('puppeteer');
const { JSDOM, VirtualConsole } = require('jsdom'); // VirtualConsoleを追加
const OpenAI = require('openai');

// ==========================================
// 設定 (Configuration)
// ==========================================
const CONFIG = {
  // ★重要: 存在しないモデル名を修正 (gpt-5-mini -> gpt-4o-mini)
  OPENAI_MODEL: "gpt-5-mini", 
  
  SYSTEM_PROMPT: `You are an expert web scraper.
Extract the "article title (title)", "article content (content)", and "site domain (domain)" from the provided HTML text and return them in JSON format.

Strict Extraction Rules:
1. Extract ONLY the content of the FIRST / PRIMARY article found in the HTML.
2. If the HTML contains multiple articles (e.g., infinite scroll, "next story"), STOP extraction immediately after the first article concludes.
3. Do not include any text from subsequent articles, "Related News", or "Recommended for you" sections.
4. Exclude advertisements, navigation menus, author bios, and social media buttons.`,
  
  USER_AGENT: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  TIMEOUT_MS: 60000, // 30000 -> 60000 に延長 (extract-readabilityに合わせる)
  REMOVE_SELECTORS: 'script, style, noscript, iframe, svg, form, footer, nav, header, aside',
  MAX_HTML_LENGTH: 30000,
};

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ==========================================
// 内部関数
// ==========================================

function cleanHtml(rawHtml, url) { // url引数を追加(ログ出力等はしないがインターフェースを合わせる)
  // --- 追加: ログ抑制用の仮想コンソール設定 ---
  const virtualConsole = new VirtualConsole();
  
  // CSSパースエラーなどは無視し、それ以外は表示する
  virtualConsole.on("jsdomError", (err) => {
    if (err.message.includes("Could not parse CSS stylesheet")) {
      return; // 無視
    }
    console.error(err);
  });
  // ----------------------------------------

  const dom = new JSDOM(rawHtml, { 
    url: "http://localhost", // URLが必要な場合のダミー
    virtualConsole: virtualConsole 
  });
  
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
    console.error(`[Browser] Launching...`);
    
    // extract-readability と同じ起動オプション
    browser = await puppeteer.launch({ 
        headless: "new", 
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] 
    });
    const page = await browser.newPage();
    
    // 【対策】不要なリソース（画像・CSS・フォント・メディア）をブロックして高速化
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const resourceType = req.resourceType();
      if (['image', 'stylesheet', 'font', 'media', 'imageset', 'object', 'beacon', 'csp_report'].includes(resourceType)) {
        req.abort();
      } else {
        req.continue();
      }
    });

    await page.setUserAgent(CONFIG.USER_AGENT);

    console.error(`[Browser] Fetching: ${url}...`);
    // 待機条件を緩和
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: CONFIG.TIMEOUT_MS });

    const rawHtml = await page.content();
    console.error('[Process] Cleaning HTML...');
    
    const cleanedHtml = cleanHtml(rawHtml, url);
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
    
    // URL情報も結果に追加
    result.url = url; 

    return result;

  } catch (error) {
    throw error;
  } finally {
    if (browser) await browser.close();
  }
}

// ==========================================
// 実行判定
// ==========================================

if (require.main === module) {
  (async () => {
    const targetUrl = process.argv[2];
    if (!targetUrl) {
      console.error('Usage: node extract_chatgpt.js <URL>');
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

module.exports = { extract };