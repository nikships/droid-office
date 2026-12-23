import { ServerTerminal, setTerminalResponder } from '../../src/server/screen.js';
type Operation = { t: 'open'; id: string; cols: number; rows: number; prelude?: string } | { t: 'data'; id: string; data: string } | { t: 'resize'; id: string; cols: number; rows: number } | { t: 'checkpoint' | 'close'; id: string };
const terminals = new Map<string, ServerTerminal>();
let reply = '';
function update(op: Operation) {
  if (op.t === 'open') {
    const term = new ServerTerminal({ cols: op.cols, rows: op.rows });
    if (op.prelude) term.write(op.prelude);
    void (setTerminalResponder(term, (data) => {
      reply += data;
    }),
    terminals.set(op.id, term));
    return;
  }
  const term = terminals.get(op.id);
  if (!term) throw new Error('Missing terminal');
  switch (op.t) {
    case 'data':
      return term.write(op.data);
    case 'resize':
      return term.resize(op.cols, op.rows);
    case 'checkpoint':
      return { title: term.title, snapshot: term.checkpoint() };
    case 'close':
      return void (term.dispose(), terminals.delete(op.id));
  }
}
export function applyOperation(line: string): string {
  reply = '';
  const result = update(JSON.parse(line) as Operation);
  return JSON.stringify({ ...result, reply });
}
