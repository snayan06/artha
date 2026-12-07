# Card-bill screenshot acceptance

**What went wrong:** the former image reader could identify money coming in, going out,
or moving between accounts, but not money paid **to a credit card**. On the deployed
version, a generated successful card receipt resulted in a purchase without a caption;
with “Paid from my bank”, the same receipt produced a mismatch.

| Owner journey | Expected result |
| --- | --- |
| Attach a successful bill receipt with “received” and “deposited to card” | One repayment; amount is not counted as new spending or income. |
| Name the paying bank in the caption | Use the bank if there is one matching saved account. The destination issuer is not the paying bank. Ambiguous accounts stay unselected. |
| Receipt shows the payment day and month, but not year | Keep the printed day and month. Ask for the year; never substitute the due date or upload date. |
| Receipt lists UPI and wallet, without figures | No inferred allocation. Choose **All from bank** or enter only the wallet share. |
| Two paid funding amounts are shown | Offer a verified split. A wallet's available balance or rewards earned are not payment contributions. |
| Caption and receipt genuinely disagree | Explain the conflicting field where possible. **Read screenshot without message** excludes the original caption from the new request and draft. |
| Bill is due or not yet paid | No repayment draft is prepared. |
| Preparing a split is interrupted | Resume the same plan; do not create new children or overwrite a confirmed leg. Confirm each transfer separately. |

**How to reproduce:** run `make check`. The hosted smoke suite generates its own receipt
images: `cd apps/api && uv run python -m artha_api.money_multimodal_smoke --provider cloudflare --hosted`
in the approved test environment. It never loads a personal screenshot or writes a ledger
entry. Use `--case card-repayment-yearless` to repeat the partial-date case alone.

Browser checks cover phone and laptop layouts. They do not replace a test on a physical
phone or certify that every receipt design can be read. See [release #86](https://github.com/snayan06/artha/pull/86)
for the deployed revision and production smoke evidence.
