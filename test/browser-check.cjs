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
  await p.unroute(/https:\/\/horizon(-testnet)?\.stellar\.org\//);
  let portfolioCalls = [];
  const native = { asset_type: "native" };
  const credit = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: issuer };
  const offer = (id) => ({ id, paging_token: String(id), seller: issuer, selling: native, buying: credit,
    price_r: { n: 1, d: 8 }, price: "0.1250000", amount: "1.0000000" });
  await p.route(/https:\/\/horizon(-testnet)?\.stellar\.org\//, async (route) => {
    const url = new URL(route.request().url());
    assert.equal(route.request().method(), "GET");
    portfolioCalls.push(url);
    if (url.hostname.includes("testnet")) return route.fulfill({ status: 404, body: "{}" });
    if (url.pathname.endsWith("/offers")) {
      const records = url.searchParams.has("cursor") ? [offer(10)] : Array.from({ length: 20 }, (_, i) => offer(30 - i));
      return route.fulfill({ json: { _embedded: { records } } });
    }
    if (url.pathname.endsWith("/trades")) {
      const row = (id) => ({ id, paging_token: id, trade_type: "liquidity_pool",
        ledger_close_time: "2026-01-01T00:00:00Z", base_account: issuer, counter_liquidity_pool_id: "b".repeat(64),
        base_asset_type: "native", base_amount: "0.1000000", counter_asset_type: "credit_alphanum4",
        counter_asset_code: "USDC", counter_asset_issuer: issuer, counter_amount: "0.0123456" });
      const records = url.searchParams.has("cursor") ? [row("10-0")] : Array.from({ length: 20 }, (_, i) => row(`${30 - i}-0`));
      return route.fulfill({ json: { _embedded: { records } } });
    }
    if (url.pathname.endsWith("/transactions")) return route.fulfill({ json: {
      _embedded: { records: [{ hash: "a".repeat(64), paging_token: "6397392", created_at: "2026-01-01T00:00:00Z",
        source_account: issuer, successful: true }] }
    } });
    return route.fulfill({ json: { account_id: issuer, balances: [{ ...native, balance: "45.0000000" }] } });
  });
  await p.getByRole("link", { name: "Portfolio" }).click();
  await p.getByRole("heading", { name: "Portfolio" }).waitFor();
  await p.getByLabel("Public account address").fill("S" + "A".repeat(55));
  await p.getByRole("button", { name: "Load account" }).click();
  await p.getByText("Enter a valid public Stellar G-address.").waitFor();
  assert.equal(portfolioCalls.length, 0);
  await p.getByLabel("Public account address").fill(issuer);
  await p.getByRole("button", { name: "Load account" }).click();
  await p.getByText("Loaded 1 balance entries on Mainnet.").waitFor();
  assert.equal(await p.locator("#account-offers tr").count(), 20);
  await p.getByRole("button", { name: "More offers" }).click();
  await p.getByText("Showing 21 offers on Mainnet.").waitFor();
  assert.equal(await p.locator("#account-offers tr").count(), 21);
  assert.ok(portfolioCalls.some((url) => url.searchParams.get("cursor") === "11"));
  assert.ok(!portfolioCalls.some(url => url.pathname.endsWith("/trades")));
  await p.getByRole("button", { name: "Load trade fills" }).click();
  await p.getByText("Showing 20 trade fills.").waitFor();
  assert.match(await p.locator("#account-trades tr").first().textContent(), /0\.1000000 XLM.*0\.0123456 USDC.*Liquidity pool/);
  await p.getByRole("button", { name: "More trade fills" }).click();
  await p.getByText("Showing 21 trade fills.").waitFor();
  assert.ok(portfolioCalls.some(url => url.pathname.endsWith("/trades") && url.searchParams.get("cursor") === "11-0"));
  assert.equal(await p.getByRole("button", { name: "More trade fills" }).isVisible(), false);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.getByLabel("Network").selectOption("testnet");
  assert.equal(await p.locator("#account-sections").isVisible(), false);
  await p.getByRole("button", { name: "Load account" }).click();
  await p.getByText(/account.*not found/i).waitFor();
  assert.equal(await p.locator("#account-sections").isVisible(), false);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.unroute(/https:\/\/horizon(-testnet)?\.stellar\.org\//);
  const draftCalls = [];
  const active = { id: "12", paging_token: "12", seller: issuer, selling: native, buying: credit,
    price_r: { n: 1, d: 8 }, price: "0.1250000", amount: "1.0000000" };
  await p.route(/https:\/\/horizon(-testnet)?\.stellar\.org\//, async (route) => {
    const url = new URL(route.request().url());
    draftCalls.push([route.request().method(), url.hostname]);
    if (url.pathname === "/offers/12") return route.fulfill({ json: active });
    if (url.pathname.endsWith("/offers")) return route.fulfill({ json: { _embedded: { records: [active] } } });
    return route.fulfill({ json: { account_id: issuer, sequence: "54321" } });
  });
  await p.getByRole("link", { name: "Testnet drafts" }).click();
  await p.getByRole("heading", { name: "Testnet order drafts" }).waitFor();
  await p.getByLabel("Public Testnet account address").fill(issuer);
  await p.getByRole("button", { name: "Load Testnet account" }).click();
  await p.getByRole("button", { name: "Prepare cancellation of offer 12" }).waitFor();
  await p.locator('#new-draft [name="base"]').fill("XLM");
  await p.locator('#new-draft [name="quote"]').fill("USDC:" + issuer);
  await p.getByLabel("Base amount").fill("2.5");
  await p.getByLabel("Limit price (quote per base)").fill("0.125");
  await p.getByRole("button", { name: "Prepare unsigned order" }).click();
  await p.getByRole("heading", { name: "Unsigned Testnet XDR" }).waitFor();
  assert.ok((await p.getByLabel("Unsigned transaction envelope").inputValue()).length > 100);
  assert.ok(await p.getByText("manageBuyOffer", { exact: true }).isVisible());
  await p.getByLabel("Base amount").fill("3");
  assert.equal(await p.locator("#draft-result").isVisible(), false);
  await p.getByRole("button", { name: "Prepare cancellation of offer 12" }).click();
  await p.getByText("Cancel existing offer", { exact: true }).waitFor();
  assert.ok(await p.getByText("manageSellOffer", { exact: true }).isVisible());
  assert.ok(draftCalls.every(([method, host]) => method === "GET" && host === "horizon-testnet.stellar.org"));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(errors.length,0,errors.join("\n"));
  console.log("Chromium: unsigned Testnet buy and cancellation previews, invalidation on edit, GET-only transport, and mobile layout passed.");
  console.log("Chromium: portfolio input validation, Mainnet, offer and trade pagination, Testnet not-found, and mobile layout passed.");
  console.log("Chromium: demo/watchlist persistence, exact ticket, three fills, cancel, read-only Mainnet, 429 recovery, empty Testnet, and 390px layout passed.");
})().catch((e)=>{console.error(e);process.exitCode=1;}).finally(async () => {
  if (browser) await browser.close();
  server.close();
});
