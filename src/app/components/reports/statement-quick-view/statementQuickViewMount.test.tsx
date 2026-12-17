import assert from 'node:assert/strict';
import test from 'node:test';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { act } from 'react';
import { closeQuickView, openQuickView } from './statementQuickViewState';

function installDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost' });
  const g = globalThis as typeof globalThis & { window: Window; document: Document; HTMLElement: typeof HTMLElement; IS_REACT_ACT_ENVIRONMENT: boolean };
  g.window = dom.window as unknown as Window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

let mountCount = 0;
let loadCount = 0;

function ParentReport() {
  const [filters, setFilters] = useState('branch-a');
  const [page, setPage] = useState(2);
  const [open, setOpen] = useState(false);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [openMs, setOpenMs] = useState(0);
  useEffect(() => {
    mountCount += 1;
  }, []);
  useEffect(() => {
    loadCount += 1;
  }, [filters, page]);
  return (
    <div>
      <div ref={scroller} id="scroller" style={{ height: 40, overflow: 'auto' }}>
        <div style={{ height: 500 }}>rows</div>
      </div>
      <span id="filters">{filters}</span>
      <span id="page">{page}</span>
      <span id="open-ms">{openMs}</span>
      <button type="button" id="set-filter" onClick={() => setFilters('branch-b')}>Filter</button>
      <button
        type="button"
        id="open"
        onClick={() => {
          const started = performance.now();
          setOpen(true);
          setOpenMs(performance.now() - started);
        }}
      >
        Open
      </button>
      <button
        type="button"
        id="close"
        onClick={() => {
          const parent = { filters, page, rows: ['kept'] as const };
          const closed = closeQuickView(parent, openQuickView(
            { entityId: 'c1', role: 'customer', label: 'Ali' },
            { companyId: 'co', branchId: null, dateFrom: '2026-01-01', dateTo: '2026-01-31', userId: null, generation: 1 },
          ));
          if (closed.parent !== parent) throw new Error('parent snapshot was replaced');
          setOpen(false);
        }}
      >
        Close
      </button>
      {open ? <div role="dialog" id="statement">Statement</div> : null}
    </div>
  );
}

test('the parent report does not remount or refetch when the statement closes', async () => {
  installDom();
  const host = document.getElementById('root');
  assert.ok(host);
  let root: Root | null = null;
  await act(async () => {
    root = createRoot(host);
    root.render(<ParentReport />);
  });
  const scroller = document.getElementById('scroller');
  assert.ok(scroller);
  scroller.scrollTop = 180;
  const mountsBefore = mountCount;
  const loadsBefore = loadCount;
  await act(async () => {
    document.getElementById('open')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  });
  assert.ok(document.getElementById('statement'));
  const openMs = Number(document.getElementById('open-ms')?.textContent);
  assert.ok(openMs >= 0 && openMs < 100, `open took ${openMs}ms`);
  console.log(`STATEMENT_OPEN_MS ${openMs.toFixed(3)}`);
  await act(async () => {
    document.getElementById('close')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  });
  assert.equal(document.getElementById('statement'), null);
  assert.equal(document.getElementById('filters')?.textContent, 'branch-a');
  assert.equal(document.getElementById('page')?.textContent, '2');
  assert.equal(mountCount, mountsBefore);
  assert.equal(loadCount, loadsBefore);
  assert.equal(scroller.scrollTop, 180);
  await act(async () => {
    root?.unmount();
  });
});
