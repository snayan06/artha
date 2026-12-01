# Set today’s account balances from a list

Use **Settings → Accounts & cards → Update all balances → Paste a list** to line up Artha with your bank or card app. This is a balance snapshot, not a list of purchases. It does not delete transactions or turn corrections into spending.

Copy the **saved names** from Accounts & cards. On each line, enter the account name, a vertical bar (`|`), and the balance in rupees:

```text
Everyday Bank | 12,345.67
Rewards Card | 290
New bank: Holiday Savings | 0
```

- An existing bank gets the balance shown. For an existing credit card, `290` means **₹290 owed**; `credit 290` means the issuer owes you ₹290. Neither changes the card limit, billing cycle, or past purchases.
- Use **New bank:** for an account you explicitly want to create, including a zero-balance one. To add a new card, choose **Add account or card** so its type, limit, and statement details are set correctly.
- Leave out anything you cannot verify. Missing accounts stay unchanged. Use the exact account name; matching ignores case and extra whitespace but never guesses a partial match. Duplicate, unknown, or archived names need attention before preview.
- The pasted list is for **today in India**. For a dated correction, use **Set actual balance** on the individual account. Do not paste account numbers, passwords, PINs or screenshots into this text field.

Choose **Preview pasted balances**. Check the date, previous and proposed balances, and any new accounts. Nothing is sent until you select **Confirm**. An existing account receives an audited adjustment if its displayed balance actually changes; a new bank starts with the reviewed opening balance.

Each row is saved separately. If part of the list fails, leave the review open and choose **Retry remaining rows**. A retry won't resubmit verified rows or generate a new request for the same change. If Artha says an account changed in the meantime, refresh accounts and review again. After closing or reloading the page, check the saved balances before starting a new list; if the new bank already exists, use its saved name without the prefix.
