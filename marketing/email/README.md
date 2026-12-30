# Emails

Paste the HTML into your email tool (Mailchimp, Brevo, Resend and so on). DigShelf itself doesn't send email.

| File | When to send | Subject | Preview text |
|---|---|---|---|
| `01-welcome.html` | Right after sign-up | Your shelf is empty. Let’s fix that. | Three quick things to put on it. |
| `02-launch.html` | Launch day, to people who asked to hear from you | DigShelf is open | Movies, shows and games. One shelf. |
| `03-bring-your-history.html` | Day 3, to members who haven’t imported | You don’t have to start over | Your old ratings can come with you. |
| `04-come-back.html` | After 30 quiet days | Which episode were you on? | We remember, even if you don’t. |

Before sending:

- Replace `https://YOUR-SITE` (or set your address and rebuild, see the main README), `[Your postal address]` and `[Your name]`.
- Swap `{{unsubscribe_link}}` for your tool's own unsubscribe tag.
- Only send marketing email to people who agreed to it. Signing up for an account isn't the same as agreeing to a newsletter in many countries, so add a tick box to the sign-up form.
