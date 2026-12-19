const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const dist = path.resolve(__dirname, "../dist");
const issuer = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const types = {".html":"text/html",".js":"text/javascript",".css":"text/css"};
let browser;
const server = http.createServer(async (req, res) => {
  try {
    const route = new URL(req.url, "http://localhost").pathname;
    const p = path.resolve(dist, "." + (route === "/" ? "/index.html" : route));
    assert.ok(p.startsWith(dist + "/"));
    const bytes = await fs.readFile(p);
    res.writeHead(200, {"Content-Type": types[path.extname(p)] || "application/octet-stream"});
    res.end(bytes);
  } catch { res.writeHead(404).end(); }
});
(async () => {
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true });
  const p = await browser.newPage({viewport:{width:1440,height:960}});
  const errors = [];
  p.on("pageerror",(e)=>errors.push(e.message));
  let requests = [], fail = false;
  await p.route(/https:\/\/horizon(-testnet)?\.stellar\.org\//, async route => {
    requests.push([route.request().method(),route.request().url()]);
    if(fail) return route.fulfill({status:429,body:"rate limit"});
    const url = new URL(route.request().url());
    return route.fulfill({status:200, json: url.pathname === "/order_book" ? {
      base:{asset_type:"native"},counter:{asset_type:"credit_alphanum4",asset_code:"USDC",asset_issuer:issuer},
      bids:[{price_r:{n:1,d:8},amount:"12.5000000"}],asks:[{price_r:{n:1,d:6},amount:"101.0000000"}]
    }:{_embedded:{records:[{ledger_close_time:"2026-01-01T00:00:00Z",base_asset_type:"native",base_amount:"4.0000000",
      counter_asset_type:"credit_alphanum4",counter_asset_code:"USDC",counter_asset_issuer:issuer,counter_amount:"0.5000000"}]}}
    });
  });
  await p.goto(origin);
  await p.getByText("Synthetic snapshot 1",{exact:false}).waitFor();
  assert.equal(requests.length,0);
  assert.ok(await p.locator("#trade-chart polyline").count());
  const market = p.locator(".markets");
  const standard = await market.boundingBox();
  await p.getByLabel("Layout").selectOption("wide");
  assert.ok((await market.boundingBox()).width > standard.width);
  await p.getByLabel("Layout").selectOption("stacked");
  assert.equal(await p.locator("#desk").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length), 1);
  await p.reload();
  assert.equal(await p.getByLabel("Layout").inputValue(), "stacked");
  await p.getByRole("link", { name: "Order ticket" }).focus();
  await p.keyboard.press("Enter");
  assert.equal(await p.locator("#ticket-heading").evaluate(el => el === document.activeElement), true);
  await p.setViewportSize({width:390,height:844});
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.setViewportSize({width:1440,height:960});
  await p.getByLabel("Layout").selectOption("standard");
  assert.equal(requests.length, 0);
  await p.getByText("Add a market",{exact:true}).click();
  await p.locator('[name="base"]').fill("XLM");
  await p.locator('[name="quote"]').fill("DEMO:"+issuer);
  await p.getByRole("button",{name:"Add to watchlist"}).click();
  await p.reload();
  await p.getByRole("button",{name:"XLM / DEMO",exact:true}).waitFor();
  await p.locator('[name="amount"]').fill("250");
  await p.locator('[name="price"]').fill("0.145");
  assert.match(await p.locator("#total").innerText(),/36\.25 USDC/);
  await p.getByRole("button",{name:"Place paper order"}).click();
  await p.getByText("Paper order paper-1 placed.",{exact:false}).waitFor();
  await p.getByRole("button",{name:"Advance demo market"}).click();
  await p.getByText("3 simulated fills.",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Fills",exact:true}).click();
  assert.equal(await p.locator("#blotter-body tr").count(),3);
  await p.locator('[name="amount"]').fill("3");
  await p.locator('[name="price"]').fill("0.01");
  await p.getByRole("button",{name:"Place paper order"}).click();
  await p.getByRole("button",{name:"Orders",exact:true}).click();
  await p.getByRole("button",{name:"Cancel paper order paper-2",exact:true}).click();
  await p.getByText("Canceled paper order paper-2.",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Mainnet",exact:true}).click();
  await p.getByText("Mainnet · Horizon",{exact:true}).waitFor();
  assert.equal(await p.locator("#best-bid").innerText(),"0.125");
  assert.equal(await p.getByRole("button",{name:"Place paper order"}).isDisabled(),true);
  fail=true;
  await p.getByRole("button",{name:"Refresh",exact:false}).click();
  await p.getByText("Mainnet · unavailable",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Testnet",exact:true}).click();
  await p.getByText("Testnet · no pair",{exact:true}).waitFor();
  assert.ok(requests.every(([method])=>method==="GET"));
  await p.getByRole("button",{name:"Demo",exact:true}).click();
  await p.setViewportSize({width:390,height:844});
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(errors.length,0,errors.join("\n"));
  console.log("Chromium: demo/watchlist persistence, exact ticket, three fills, cancel, read-only Mainnet, 429 recovery, empty Testnet, and 390px layout passed.");
})().catch((e)=>{console.error(e);process.exitCode=1;}).finally(async () => {
  if (browser) await browser.close();
  server.close();
});
