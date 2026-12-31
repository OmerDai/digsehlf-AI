// Passwords that appear at the top of every leaked-password list. Attackers try these
// first, so DigShelf refuses them (and anything that is just the username or email).
const COMMON = new Set(
  `123456 123456789 12345678 password qwerty123 qwerty1 111111 12345 1234567 qwerty 1234567890 123123 000000
  iloveyou 1q2w3e4r 1q2w3e4r5t 1qaz2wsx qwertyuiop abc123 abcd1234 password1 password123 passw0rd p@ssw0rd
  admin123 administrator letmein welcome welcome1 welcome123 monkey dragon football baseball sunshine princess
  shadow master superman batman trustno1 starwars whatever freedom computer michael jennifer jordan23 charlie
  qazwsxedc zaq12wsx asdfghjkl asdfasdf asdf1234 zxcvbnm zxcvbnm123 987654321 11111111 00000000 22222222
  88888888 12341234 11223344 123321123 654321 666666 777777 888888 999999 121212 112233 123qwe 123abc
  1qazxsw2 q1w2e3r4 q1w2e3r4t5 a1b2c3d4 aa123456 changeme secret123 test1234 testtest guest123 hello123
  loveyou iloveyou1 football1 baseball1 soccer123 hockey123 pokemon123 minecraft fortnite netflix123
  movies123 digshelf digshelf123 letmein123 default123 password! password12 password1234 qwerty12 qwerty1234`
    .split(/\s+/)
    .filter(Boolean),
);

/** null when fine, or a short reason why the password is too easy to guess. */
export function weakPasswordReason(password, { username = '', email = '' } = {}) {
  const p = String(password).toLowerCase();
  if (COMMON.has(p)) return 'That password is on the list of the most common ones. Please choose something harder to guess.';
  if (/^(.)\1+$/.test(p)) return 'Please choose a password that isn’t one character repeated.';
  if (/^(0123456789|1234567890|abcdefghij|qwertyuiop)/.test(p) && p.length <= 12) return 'Please choose something harder to guess than a keyboard pattern.';
  const name = String(username).toLowerCase();
  const local = String(email).toLowerCase().split('@')[0];
  // Just the username or email name, maybe with digits or symbols around it ("alice2024!").
  const core = p.replace(/[^\p{L}]/gu, '');
  if ((name.length >= 3 && core === name.replace(/[^\p{L}]/gu, '')) || (local.length >= 3 && core === local.replace(/[^\p{L}]/gu, ''))) {
    return 'Please don’t use just your username or email as your password.';
  }
  return null;
}
