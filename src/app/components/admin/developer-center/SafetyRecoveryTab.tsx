import React from 'react';
import { SAFETY_CENTER_FACTS } from '@/app/lib/safetyCenterStatus';

/** Read-only status. No restore button, shell, or credentials. */
export function SafetyRecoveryTab() {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Recorded evidence from the reviewed checkpoint and the 2026-12-13 restore test.
        This screen does not query production and does not report a live success it has not verified.
        Recovery of production stays on the server, with a separate approval.
      </p>
      <table className="w-full text-sm border border-border">
        <thead className="bg-muted">
          <tr>
            <th className="text-left p-2">Item</th>
            <th className="text-left p-2">Status</th>
          </tr>
        </thead>
        <tbody>
          {SAFETY_CENTER_FACTS.map((row) => (
            <tr key={row.label} className="border-t border-border">
              <td className="p-2">{row.label}</td>
              <td className="p-2">
                <span className="uppercase text-xs mr-2">{row.state}</span>
                {row.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
