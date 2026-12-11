/**
 * Thrown by a {@link SlippageModel} to refuse an order the way a venue does: nothing trades. A
 * refused entry spends nothing and a refused exit leaves the position open; either pays the
 * emulator's network fee, and the run counts it in `refusedOrders`. The message says why.
 */
export class OrderRefusedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "OrderRefusedError";
  }
}
