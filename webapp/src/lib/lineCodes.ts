/**
 * Bildet jede verschiedene Zeile auf genau ein Zeichen ab, damit fast-diff ganze Zeilen vergleicht.
 * Surrogate bleiben ausgespart, sonst wuerde fast-diff zwei Zeilen als ein Zeichen behandeln.
 */
export class LineCodes {
  private readonly codes = new Map<string, string>();
  private next = 0x100;

  /** `null`, wenn der Zeichenvorrat (rund 63.000 verschiedene Zeilen) erschoepft ist. */
  encode(line: string): string | null {
    const known = this.codes.get(line);
    if (known !== undefined) {
      return known;
    }
    if (this.next === 0xd800) {
      this.next = 0xe000;
    }
    if (this.next > 0xffff) {
      return null;
    }
    const code = String.fromCharCode(this.next++);
    this.codes.set(line, code);
    return code;
  }

  entries(): IterableIterator<[string, string]> {
    return this.codes.entries();
  }
}
