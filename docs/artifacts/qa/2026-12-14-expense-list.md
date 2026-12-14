# Money Chat: check a day’s expenses

Paste a dated list into Money Chat. “Which of these have I already added?” asks
for a comparison. “Check these and help me add the rest” asks for review drafts.
Payment-account subtotals and the grand total check the arithmetic; neither is a purchase.

The model chooses the tool from the original message. Neither bullet points, a
line count nor a keyword can override its decision. For reconciliation it reads
the full request, identifies purchase and account words, cites the relevant
phrases, distinguishes totals from purchases, and can ask a focused question.
It receives a category catalog to suggest tags. The backend verifies the literal amounts
in integer paise and reads only posted INR expenses from the signed-in household
for that India calendar day. It does not send the returned ledger rows to the model.

| Comparison | Result |
| --- | --- |
| Same day, account, amount and normalized purchase label | Mark as recorded; consume one existing entry. |
| Same day, account and amount; different label | Show as a possible match if an unmatched posted payment remains. Ask for review. |
| No matching payment on the resolved account | Offer a draft if requested. Each purchase still requires confirmation. |
| Missing or ambiguous account | Leave the account open. Do not claim the purchase is missing. |
| Wrong subtotal, ambiguous price or multiple days | Explain what needs checking. Do not prepare a partial list. |

Scope: one day, up to 24 purchase lines within the chat message limit. Compared
entries are posted payments, not unsaved chat drafts. Comparison is a snapshot;
the existing duplicate check still runs when the user saves. Card repayments,
refunds and transfers are not purchases in this workflow.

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
