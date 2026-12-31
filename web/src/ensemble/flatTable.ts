/**
 * Reads one table of a FlatBuffer, the form of the index files of an Icechunk store. The official
 * reader is only under Apache-2.0, which does not fit our license, and this is all we need of it.
 * A read past the end throws a RangeError. Source: https://flatbuffers.dev/internals/
 */

const FIELD_LIST_HEADER_BYTES = 4;

export class FlatTable {
  private constructor(
    private readonly view: DataView,
    private readonly start: number,
  ) {}

  static root(bytes: Uint8Array): FlatTable {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return new FlatTable(view, view.getUint32(0, true));
  }

  /** Where the value of a field is, or null if it was left out. Fields count from 0. */
  private find(field: number): number | null {
    const fieldList = this.start - this.view.getInt32(this.start, true);
    const entry = FIELD_LIST_HEADER_BYTES + field * Uint16Array.BYTES_PER_ELEMENT;
    if (entry >= this.view.getUint16(fieldList, true)) return null;
    const offset = this.view.getUint16(fieldList + entry, true);
    return offset === 0 ? null : this.start + offset;
  }

  uint32(field: number): number {
    const at = this.find(field);
    return at === null ? 0 : this.view.getUint32(at, true);
  }

  uint64(field: number): number {
    const at = this.find(field);
    return at === null ? 0 : Number(this.view.getBigUint64(at, true));
  }

  /** A value of fixed size that sits in the table itself. Empty if it was left out. */
  fixedBytes(field: number, sizeBytes: number): Uint8Array {
    const at = this.find(field);
    return at === null ? new Uint8Array() : this.slice(at, sizeBytes);
  }

  table(field: number): FlatTable | null {
    const at = this.find(field);
    return at === null ? null : this.tableAt(at);
  }

  tables(field: number): FlatTable[] {
    return this.listItems(field).map((at) => this.tableAt(at));
  }

  uint32s(field: number): number[] {
    return this.listItems(field).map((at) => this.view.getUint32(at, true));
  }

  bytes(field: number): Uint8Array {
    const list = this.findList(field);
    return this.slice(list.first, list.count);
  }

  text(field: number): string {
    return new TextDecoder().decode(this.bytes(field));
  }

  /** Where each item of a list is, for items of 4 bytes. */
  private listItems(field: number): number[] {
    const { first, count } = this.findList(field);
    return Array.from({ length: count }, (_, i) => first + i * Uint32Array.BYTES_PER_ELEMENT);
  }

  private findList(field: number): { first: number; count: number } {
    const at = this.find(field);
    if (at === null) return { first: 0, count: 0 };
    const start = this.followOffset(at);
    const count = this.view.getUint32(start, true);
    if (count > this.view.byteLength) throw new RangeError('A list is longer than its file.');
    return { first: start + Uint32Array.BYTES_PER_ELEMENT, count };
  }

  private tableAt(at: number): FlatTable {
    return new FlatTable(this.view, this.followOffset(at));
  }

  private followOffset(at: number): number {
    return at + this.view.getUint32(at, true);
  }

  private slice(at: number, sizeBytes: number): Uint8Array {
    if (at + sizeBytes > this.view.byteLength) throw new RangeError('A value ends past its file.');
    return new Uint8Array(this.view.buffer, this.view.byteOffset + at, sizeBytes);
  }
}
