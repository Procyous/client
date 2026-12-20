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
  let requests = [], fail = false, tradeAt = "2026-01-01T00:00:00Z", tradeAmount = "0.5000000";
  await p.route(/https:\/\/horizon(-testnet)?\.stellar\.org\//, async route => {
    requests.push([route.request().method(),route.request().url()]);
    if(fail) return route.fulfill({status:429,body:"rate limit"});
    const url = new URL(route.request().url());
    if (url.pathname === "/assets") {
      assert.equal(url.searchParams.get("asset_code"), "USDC");
      return route.fulfill({ status: 200, json: { _embedded: { records: [
        { asset_code: "USDC", asset_type: "credit_alphanum4", asset_issuer: issuer, paging_token: "USDC_" + issuer + "_credit_alphanum4" }
      ] } } });
    }
    if (url.pathname === "/trade_aggregations") {
      const stamp = Number(url.searchParams.get("end_time")) - Number(url.searchParams.get("resolution"));
      return route.fulfill({ status: 200, json: { _embedded: { records: Array.from({length: 21}, (_, index) =>
        ({ timestamp: String(stamp - (20 - index) * Number(url.searchParams.get("resolution"))), open: "0.12", high: "0.15", low: "0.11", close: index === 20 ? "0.14" : "0.12", base_volume: "19" }))
      } } });
    }
    return route.fulfill({status:200, json: url.pathname === "/order_book" ? {
      base:{asset_type:"native"},counter:{asset_type:"credit_alphanum4",asset_code:"USDC",asset_issuer:issuer},
      bids:[{price_r:{n:1,d:8},amount:"12.5000000"}],asks:[{price_r:{n:1,d:6},amount:"101.0000000"}]
    }:{_embedded:{records:[{ledger_close_time:tradeAt,base_asset_type:"native",base_amount:"4.0000000",
      counter_asset_type:"credit_alphanum4",counter_asset_code:"USDC",counter_asset_issuer:issuer,counter_amount:tradeAmount}]}}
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
  assert.match(await p.locator("#paper-balances").innerText(), /963\.75\s+36\.25/);

  await p.getByRole("button",{name:"Advance demo market"}).click();
  await p.getByText("3 simulated fills.",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Fills",exact:true}).click();
  assert.equal(await p.locator("#blotter-body tr").count(),3);
  await p.locator('[name="amount"]').fill("3");
  await p.locator('[name="price"]').fill("0.01");
  await p.getByRole("button",{name:"Place paper order"}).click();
  await p.getByRole("button",{name:"Orders",exact:true}).click();
  await p.getByRole("button",{name:"Amend paper order paper-2",exact:true}).click();
  await p.locator('[name="amount"]').fill("21");
  await p.getByRole("button",{name:"Replace paper order"}).click();
  await p.getByText("Paper order paper-2 replaced by paper-3.",{exact:true}).waitFor();
  assert.match(await p.locator("#paper-balances").innerText(), /0\.21/);
  await p.getByRole("button",{name:"Cancel paper order paper-3",exact:true}).click();
  await p.getByText("Canceled paper order paper-3.",{exact:true}).waitFor();
  const [download] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", {name:"Export paper session"}).click()]);
  assert.match(download.suggestedFilename(), /^procyous-paper-session-.+\.json$/);
  const report = JSON.parse(await fs.readFile(await download.path(), "utf8"));
  assert.equal(report.simulated, true);
  assert.equal(report.orders.length, 3);
  assert.equal(report.fills.length, 3);
  assert.equal(report.orders.at(-1).status, "canceled");
  assert.equal(report.balances.find((row) => row.asset.code === "USDC").held, "0");
  assert.equal(report.startingBalances[0].balance, "1000");
  assert.equal(requests.length, 0);
  assert.equal(report.version, 1);
  await p.reload();
  const fee = p.getByRole("checkbox",{name:"Simulate a 0.10% fill fee"});
  assert.equal(await fee.isChecked(), false);
  await fee.check();
  await p.locator('[name="amount"]').fill("250");
  await p.locator('[name="price"]').fill("0.145");
  await p.getByRole("button",{name:"Place paper order"}).click();
  assert.equal(await fee.isDisabled(), true);
  assert.match(await p.locator("#paper-balances").innerText(), /963\.71375\s+36\.28625/);
  await p.getByRole("button",{name:"Advance demo market"}).click();
  await p.getByText("3 simulated fills.",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Fills",exact:true}).click();
  assert.match(await p.locator("#blotter-body").innerText(), /0\.0[0-9]+ USDC/);
  const [feeDownload] = await Promise.all([p.waitForEvent("download"), p.getByRole("button",{name:"Export paper session"}).click()]);
  const feeReport = JSON.parse(await fs.readFile(await feeDownload.path(), "utf8"));
  assert.equal(feeReport.version, 2);
  assert.equal(feeReport.feeModel.quoteFeeBps, 10);
  assert.ok(feeReport.fills.every(fill => Number(fill.quoteFee) > 0));
  assert.equal(requests.length, 0);
  await p.getByRole("button",{name:"Mainnet",exact:true}).click();
  await p.getByText("Mainnet · Horizon",{exact:true}).waitFor();
  assert.equal(await p.locator("#best-bid").innerText(),"0.125");
  assert.equal(await p.getByRole("button",{name:"Place paper order"}).isDisabled(),true);
  await p.getByLabel("Interval").selectOption("15m");
  await p.getByText("21 traded buckets",{exact:false}).waitFor();
  assert.equal(await p.locator("#candle-open").innerText(),"0.12");
  assert.equal(await p.locator("#candle-volume").innerText(),"19");
  assert.equal(await p.locator("#trade-chart rect").count(),21);
  assert.ok(requests.some(([,url]) => new URL(url).searchParams.get("resolution") === "900000"));
  await p.getByLabel("Price study").selectOption("20");
  await p.getByText("SMA 20: 0.121 quote per base.").waitFor();
  assert.equal(await p.locator(".study-line").count(), 1);
  await p.getByRole("slider").focus();
  await p.keyboard.press("ArrowLeft");
  await p.getByText("SMA 20: 0.12 quote per base.").waitFor();
  assert.match(await p.getByRole("slider").getAttribute("aria-valuetext"), /UTC; close 0.12/);
  await p.getByLabel("Price study").selectOption("50");
  await p.getByText("SMA 50: needs 50 consecutive completed candles.").waitFor();
  await p.setViewportSize({width:390,height:844});
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.setViewportSize({width:1440,height:960});
  await p.clock.install();
  const beforePoll = requests.length;
  await p.getByLabel("Auto-refresh (30s)").check();
  await p.clock.fastForward(31001);
  await p.getByText("21 traded buckets",{exact:false}).waitFor();
  assert.ok(requests.length >= beforePoll + 3);
  await p.getByLabel("Auto-refresh (30s)").uncheck();
  await p.getByText("Find issued assets", { exact: true }).click();
  await p.getByLabel("Exact asset code").fill("USDC");
  await p.getByRole("button", { name: "Search Horizon" }).click();
  await p.getByText("1 issued asset on this page.").waitFor();
  assert.equal(await p.locator("#asset-results code").innerText(), issuer);
  await p.getByRole("button", { name: "Use as quote" }).click();
  assert.equal(await p.locator('[name="quote"]').inputValue(), "USDC:" + issuer);
  await p.getByText("Price alerts", { exact: true }).click();
  await p.getByLabel("Price in quote units").fill("0.13");
  await p.getByRole("button", { name: "Add alert for selected market" }).click();
  await p.getByText("Watching", { exact: true }).waitFor();
  tradeAt = "2026-01-01T00:00:05Z";
  tradeAmount = "0.5600000";
  await p.getByRole("button", { name: "Refresh", exact: false }).click();
  await p.getByText("Reached at 0.14", { exact: true }).waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.setViewportSize({ width: 1440, height: 960 });

  assert.equal(await p.getByRole("button",{name:"Export paper session"}).isVisible(),false);
  assert.equal(await fee.isVisible(),false);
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
  console.log("Chromium: paper holds, amendments, export, fees, workspace layout, OHLC studies, polling, issuer discovery, alerts, read-only market modes, and responsive layout passed.");
})().catch((e)=>{console.error(e);process.exitCode=1;}).finally(async () => {
  if (browser) await browser.close();
  server.close();
});
