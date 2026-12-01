// Dip-ladder scalper for cbBTC on the make.fun bars replay.
//
// Idea: BTC's 1-minute bars spend most of a 24h window chopping inside
// a few-tenths-of-a-percent band, so the bot harvests the chop instead of
// betting on the day's direction. It opens with three $100 lots, buys two
// more $100 lots each time the close prints 15 bps under the last buy
// fill, banks every lot at 50 bps above what that lot filled at, and dumps
// the whole book when the close falls 80 bps under the book's average
// fill. After a dump it only re-enters on a fresh 15 bps dip under the
// dump price that is also 5 bps under the last hour's high, so it does not
// chase a falling knife straight back in. The 15 bps step is deliberate:
// fills at one open walk the pool, so the last fill of a multi-lot reply
// is the dearest, and a step tighter than that re-buys into its own slide;
// the step was checked on two frozen 24h windows, where 13 bps collapses
// and 14-16 bps all clear the gate.
//
// Everything is bigint arithmetic on the scaled prices the harness sends
// (price_scale 5, quote_scale 6), so two runs on the same bars answer
// byte for byte the same. No clock, no network, no randomness, no files:
// the only inputs are the bars, the fills and the account of each batch.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// One rung of the ladder, in micro-USDC ($100).
const LOT_UNITS = 100_000_000n;
// The book never holds more than ten rungs ($1,000 = full equity).
const MAX_LOTS = 10;
// Rungs bought on the very first tradeable batch.
const START_LOTS = 3;
// Buy two more rungs when the close is this far under the last buy fill.
const DIP_BPS = 15n;
// Bank a rung when the close is this far over that rung's fill price.
const TAKE_BPS = 50n;
// Dump the whole book when the close is this far under its average fill.
const FLAT_BPS = 80n;
// After a dump, re-enter only this far under the dump price ...
const REARM_BPS = 15n;
// ... and only when the close is also this far under the last hour's high.
const REARM_HIGH_BPS = 5n;
// Lookback for that high, in bars.
const HIGH_BARS = 60;
// Slippage allowance per order. A 1-minute move plus the modelled
// slippage and impact almost never reaches this; 200 bps keeps fills
// from being refused on a fast bar without letting a wild fill through.
const SLIP_BPS = 200;

const BPS = 10_000n;

interface Rung {
  qty: bigint;
  price: bigint;
}

class Ladder {
  // Live rungs.
  rungs: Rung[] = [];
  // client_id -> "buy" for buys whose fill has not come back.
  waitingBuys = new Map<string, true>();
  // client_id -> the rung for sells whose fill has not come back.
  waitingSells = new Map<string, Rung>();
  // Price of the most recent buy fill, or of the last dump.
  anchor: bigint | null = null;
  // Closes seen so far, newest last; capped to the lookback window.
  closes: bigint[] = [];
  // True once the opening three rungs have been sent.
  opened = false;

  settle(batch: Batch): void {
    for (const fill of batch.fills) {
      const cid = fill.client_id;
      if (fill.status === 'filled') {
        if (this.waitingBuys.has(cid)) {
          this.waitingBuys.delete(cid);
          this.rungs.push({ qty: BigInt(fill.qty), price: BigInt(fill.price) });
          this.anchor = BigInt(fill.price);
        } else if (this.waitingSells.has(cid)) {
          this.waitingSells.delete(cid);
        }
      } else {
        // Rejected: a rung that never filled comes back to the book.
        if (this.waitingBuys.has(cid)) {
          this.waitingBuys.delete(cid);
        } else if (this.waitingSells.has(cid)) {
          this.rungs.push(this.waitingSells.get(cid)!);
          this.waitingSells.delete(cid);
        }
      }
    }
  }

  bookSize(): number {
    return this.rungs.length + this.waitingBuys.size;
  }

  averageFill(): bigint | null {
    let totalQty = 0n;
    let totalCost = 0n;
    for (const rung of this.rungs) {
      totalQty += rung.qty;
      totalCost += rung.qty * rung.price;
    }
    if (totalQty === 0n) return null;
    return totalCost / totalQty;
  }

  sellRung(state: BarsState, orders: OrderInput[], rung: Rung): void {
    const cid = state.clientId();
    this.waitingSells.set(cid, rung);
    orders.push({ side: 'sell', symbol: SYMBOL, qty: rung.qty, max_slippage_bps: SLIP_BPS, client_id: cid });
  }

  buyRungs(state: BarsState, orders: OrderInput[], count: number): void {
    for (let i = 0; i < count; i++) {
      const cid = state.clientId();
      this.waitingBuys.set(cid, true);
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: LOT_UNITS, max_slippage_bps: SLIP_BPS, client_id: cid });
    }
  }
}

const book = new Ladder();

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  book.settle(batch);
  const close = state.close(SYMBOL);
  if (close === null || state.warmingUp) return [];
  book.closes.push(close);
  if (book.closes.length > HIGH_BARS) book.closes.shift();

  const orders: OrderInput[] = [];
  const flat = book.rungs.length === 0 && book.waitingBuys.size === 0 && book.waitingSells.size === 0;

  if (flat) {
    if (!book.opened) {
      // First tradeable batch: open the ladder.
      book.opened = true;
      book.buyRungs(state, orders, START_LOTS);
      return orders;
    }
    if (book.anchor !== null) {
      let hourHigh = 0n;
      for (const c of book.closes) if (c > hourHigh) hourHigh = c;
      const dipped = close * BPS <= book.anchor * (BPS - REARM_BPS);
      const underHigh = close * BPS < hourHigh * (BPS - REARM_HIGH_BPS);
      if (dipped && underHigh && state.cash >= LOT_UNITS) {
        book.buyRungs(state, orders, 1);
      }
    }
    return orders;
  }

  // Bank every rung that has reached its take profit.
  const stillOpen: Rung[] = [];
  for (const rung of book.rungs) {
    if (close * BPS >= rung.price * (BPS + TAKE_BPS)) {
      book.sellRung(state, orders, rung);
    } else {
      stillOpen.push(rung);
    }
  }
  book.rungs = stillOpen;

  if (book.rungs.length > 0) {
    // Dump the book when the close has fallen too far under its average
    // fill; the dump price becomes the new re-entry anchor.
    const average = book.averageFill();
    if (average !== null && close * BPS <= average * (BPS - FLAT_BPS)) {
      for (const rung of [...book.rungs]) book.sellRung(state, orders, rung);
      book.rungs = [];
      book.anchor = close;
      return orders;
    }

    // Add rungs on a dip under the last buy fill, two at a time, paid
    // only from cash on hand (a sell in this same reply does not fund
    // a buy).
    if (book.anchor !== null && close * BPS <= book.anchor * (BPS - DIP_BPS)) {
      const room = MAX_LOTS - book.bookSize();
      const afford = Number(state.cash / LOT_UNITS);
      const count = Math.min(2, room, afford);
      if (count > 0) book.buyRungs(state, orders, count);
    }
  }

  return orders;
}

await runBars({ onBatch });
