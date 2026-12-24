const A = 65;
/** Rotor I of the Enigma I: the contact on one face that each letter A to Z is wired to on the other. */
export const ROTOR_I = 'EKMFLGDQVZNTOWYHXUSPAIBRCJ';
const ROTORS = [
  { wiring: ROTOR_I, notch: 'Q' },
  { wiring: 'AJDKSIRUXBLHWTMCQGZNPYFVOE', notch: 'E' },
  { wiring: 'BDFHJLCPRTXVZNYEIWGAKMUSQO', notch: 'V' },
] as const;
const REFLECTOR_B = 'YRUHQSLDPXNGOKMIEBFZCWVJAT';

const mod = (n: number) => ((n % 26) + 26) % 26;
const forward = (wiring: string, at: number, x: number) => mod(wiring.charCodeAt(mod(x + at)) - A - at);
const back = (wiring: string, at: number, x: number) => mod(wiring.indexOf(String.fromCharCode(A + mod(x + at))) - at);

/** An Enigma I with rotors I, II, III and reflector B, every ring at A, starting from AAA. The same call encodes and decodes. */
export function enigma(text: string): string {
  const at = [0, 0, 0];
  let out = '';
  for (const letter of text) {
    const middle = String.fromCharCode(A + at[1]) === ROTORS[1].notch;
    const right = String.fromCharCode(A + at[2]) === ROTORS[2].notch;
    if (middle) at[0] = mod(at[0] + 1);
    if (middle || right) at[1] = mod(at[1] + 1);
    at[2] = mod(at[2] + 1);
    let x = letter.charCodeAt(0) - A;
    for (const i of [2, 1, 0]) x = forward(ROTORS[i].wiring, at[i], x);
    x = REFLECTOR_B.charCodeAt(x) - A;
    for (const i of [0, 1, 2]) x = back(ROTORS[i].wiring, at[i], x);
    out += String.fromCharCode(A + x);
  }
  return out;
}

export const PLAIN = 'LOVEYOUSTILL';
export const CIPHER = enigma(PLAIN);
