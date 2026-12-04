import type { Schematic } from '../../core/model/types';
import type { Net, Netlist } from '../../core/schematic/netlist';

/** The netlist (what the PCB stage will receive). Clicking a net highlights its parts and wires. */
export function NetsPanel({ schematic, netlist, onPick }: { schematic: Schematic; netlist: Netlist; onPick: (net: Net) => void }) {
  const ref = new Map(schematic.components.map((c) => [c.id, c.ref]));
  if (netlist.nets.length === 0) return <p className="muted">No nets yet.</p>;
  return (
    <ul className="nets">
      {netlist.nets.map((net) => (
        <li key={net.name}>
          <button className="net" onClick={() => onPick(net)}>
            <strong>{net.name}</strong>
            <span className="muted"> ({net.pins.length} pin{net.pins.length === 1 ? '' : 's'})</span>
            <div className="pins">{net.pins.map((p) => `${ref.get(p.compId)}.${p.pinId}`).join(', ')}</div>
          </button>
        </li>
      ))}
    </ul>
  );
}
