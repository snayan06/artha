# Money Chat: check remembered purchases across dates

Paste a dated list of purchases and its totals into Money Chat; no command is needed.
The app checks what is already recorded before offering the missing entries for review.
“Pls check and add” requests the same review. “Just check” requests a comparison only.
Payment-account subtotals and the grand total check the arithmetic; neither is a purchase.

The model chooses a tool from the original message. If it selects the short-batch
tool for more lines than that tool can represent, it interprets the full message
with the comparison tool instead. Formatting alone cannot turn an explanation or
report into a draft. For reconciliation the model reads
the full request, identifies purchase and account words, cites the relevant
phrases, distinguishes totals from purchases, and can ask a focused question.
It receives a category catalog to suggest tags. The backend verifies the literal amounts
in integer paise and reads only posted INR expenses from the signed-in household
for the India calendar dates cited by the model. It does not send the returned ledger rows to the model.

| Comparison | Result |
| --- | --- |
| Same day, account, amount and normalized purchase label | Mark as recorded; consume one existing entry. |
| Same day, account and amount; different label | Show as a possible match if an unmatched posted payment remains. Ask for review. |
| Same day and purchase label but one of the account or amount differs | Show as a possible match, not a confirmed duplicate. |
| No matching payment on the resolved account | Offer a draft if requested. Each purchase still requires confirmation. |
| Missing or ambiguous account | Leave the account open. Do not claim the purchase is missing. |
| Wrong subtotal | Compare the remembered rows anyway. Show the amounts that differ. Never invent a purchase for the difference. Ask before offering drafts based on the listed amounts. |
| Unverifiable price, date or incomplete ledger read | Do not prepare a partial list. |

Scope: up to seven dated sections, 40 purchases and 2,000 characters in a text message.
Chat preserves an oversized paste and asks the writer to shorten it. Compared
entries are posted payments, not unsaved chat drafts. Comparison is a snapshot;
the existing duplicate check still runs when the user saves. Card repayments,
refunds and transfers are not purchases in this workflow.

**Multi-day acceptance (15 December):** A synthetic 29-purchase list covered four
dates, repeated labels, one posted match, one uncertain match and a footer mismatch.
With the live hosted model and an isolated read-only ledger, a bare paste reported
the mismatch and the comparison. “Just compare” returned an answer without drafts.
Correct totals produced 28 unposted review cards, including the uncertain match.
Local browser checks at 360, 390 and 1440 pixels covered preservation of an oversized
paste and disabled submission. Automated tests cover date carryover, checkout amounts,
one-to-one matches, conflicting totals and preserving the original text for clarification.
Neither inference nor comparison posts purchases. This is not a claim that a personal
ledger was reconciled, or that every informal phrasing has been evaluated.

**Acceptance:** Fictional one-day fixture, 14 purchases including repeated values,
one previously posted payment. Against the candidate app, a signed-in disposable
owner used the hosted model through Money Chat. At a 390px viewport, “just check”
returned one recorded and 13 missing. At 1440px, “add the missing ones” offered
the same comparison and persisted 13 pending drafts. Neither flow called ledger
confirmation. Automated checks also cover inaccurate subtotals, read-only wording,
repeated identical purchases, ambiguous accounts and model-proposed words not
found in the source. Phone-width automation is not a physical-device test.

In a separate hosted-model check, a **single paragraph** described two purchases
on different tenders. Asking whether either was recorded returned a read-only
answer; asking to add whichever was missed returned two review drafts. A third
request deliberately misstated the grand total and produced a clarification,
not drafts. These are observed examples, not a guarantee for every phrasing.

**No-command regression:** On 14 December, a disposable account with one posted
purchase submitted a synthetic 14-purchase report to the candidate API and live
hosted model. Without an instruction, and again with “pls check and add”, the
result omitted the posted purchase and offered the other 13 with their original
amounts, descriptions, dates and payment accounts. “Just check” returned counts
and no drafts. A different description for the same card and amount was marked
as a possible match. A grand total off by one rupee showed both totals and
returned no drafts. None of these checks wrote to the ledger.
