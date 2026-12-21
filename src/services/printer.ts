/// <reference types="web-bluetooth" />
/// <reference types="w3c-web-usb" />
/// <reference types="w3c-web-serial" />
import { api, session } from './api';
import { toast } from 'sonner';
import { receiptText, escPos, type Receipt } from '@/utils/receipt';

export type Mode = 'browser' | 'usb' | 'bluetooth' | 'serial' | 'network';
type Link = {
  name: string;
  send: (bytes: Uint8Array<ArrayBuffer>) => Promise<void>;
  close: () => Promise<void> | void;
};
const services = [
  0x18f0,
  0xff00,
  0xae00,
  0xaf00,
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
];
const listeners = new Set<() => void>();
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
let link: Link | undefined;
let state = {
  mode: 'browser' as Mode,
  name: '',
  busy: false,
};
window.addEventListener('medstock-session-change', () => {
  const old = link;
  link = undefined;
  update({ mode: 'browser', name: '' });
  if (old)
    void Promise.resolve()
      .then(() => old.close())
      .catch(() => {});
});
export const printerState = () => state;
function update(change: Partial<typeof state>) {
  state = { ...state, ...change };
  listeners.forEach((fn) => fn());
}
function lost(device: Link) {
  if (device === link) {
    link = undefined;
    update({ name: '' });
  }
}
export function available(mode: Mode) {
  return mode === 'browser' || mode === 'network' || !!navigator[mode];
}
async function bluetooth(): Promise<Link> {
  const device = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: services,
  });
  if (!device.gatt) throw Error('Select a Bluetooth LE printer.');
  const server = await device.gatt.connect();
  try {
    for (const service of await server.getPrimaryServices()) {
      const out = (await service.getCharacteristics()).find(
        (c) => c.properties.writeWithoutResponse || c.properties.write,
      );
      if (!out) continue;
      const connection: Link = {
        name: device.name || 'Bluetooth LE',
        close: () => server.disconnect(),
        async send(bytes) {
          for (let i = 0; i < bytes.length; i += 20) {
            const chunk = bytes.slice(i, i + 20);
            if (out.properties.writeWithoutResponse) {
              await out.writeValueWithoutResponse(chunk);
              await new Promise((resolve) => setTimeout(resolve, 15));
            } else await out.writeValueWithResponse(chunk);
          }
        },
      };
      device.addEventListener('gattserverdisconnected', () => lost(connection), { once: true });
      return connection;
    }
    throw Error('No writable Bluetooth printer service found.');
  } catch (error) {
    server.disconnect();
    throw error;
  }
}
async function usb(): Promise<Link> {
  const device = await navigator.usb.requestDevice({ filters: [{ classCode: 7 }] });
  await device.open();
  try {
    if (!device.configuration)
      await device.selectConfiguration(device.configurations[0].configurationValue);
    for (const iface of device.configuration?.interfaces ?? []) {
      const out = iface.alternate.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (iface.alternate.interfaceClass !== 7 || !out) continue;
      await device.claimInterface(iface.interfaceNumber);
      const unplug = (event: USBConnectionEvent) => {
        if (event.device === device) {
          navigator.usb.removeEventListener('disconnect', unplug);
          lost(connection);
        }
      };
      const connection: Link = {
        name: device.productName || 'USB printer',
        close() {
          navigator.usb.removeEventListener('disconnect', unplug);
          return device.close();
        },
        async send(bytes) {
          const result = await device.transferOut(out.endpointNumber, bytes);
          if (result.status !== 'ok' || result.bytesWritten !== bytes.length)
            throw Error('Incomplete USB print.');
        },
      };
      navigator.usb.addEventListener('disconnect', unplug);
      return connection;
    }
    throw Error('No USB printer output found. Try browser printing.');
  } catch (error) {
    await device.close();
    throw error;
  }
}
async function serial(baudRate: number): Promise<Link> {
  const port = await navigator.serial.requestPort();
  await port.open({ baudRate });
  const connection: Link = {
    name: 'Serial / ' + baudRate + ' baud',
    close: () => port.close(),
    async send(bytes) {
      if (!port.writable) throw Error('Reconnect the serial printer.');
      const writer = port.writable.getWriter();
      try {
        await writer.write(bytes);
      } finally {
        writer.releaseLock();
      }
    },
  };
  port.addEventListener('disconnect', () => lost(connection), { once: true });
  return connection;
}
export async function connect(mode: Mode, baudRate: number) {
  if (state.busy) return;
  update({ busy: true });
  try {
    const owner = session();
    const next =
      mode === 'usb'
        ? await usb()
        : mode === 'serial'
          ? await serial(baudRate)
          : mode === 'bluetooth'
            ? await bluetooth()
            : undefined;
    if (!owner || owner !== session()) {
      await next?.close();
      return;
    }
    const old = link;
    link = next;
    update({ mode, name: next?.name ?? '' });
    await old?.close();
  } finally {
    update({ busy: false });
  }
}
export async function sendDirect(receipt: Receipt) {
  if (state.busy) throw Error('Printer busy. Check the receipt before reprinting.');
  update({ busy: true });
  try {
    if (state.mode === 'network') {
      await api(
        '/printer/print',
        'POST',
        receipt.invoice
          ? { invoiceId: receipt.invoice.id }
          : { testWidth: receipt.settings.thermalPaperWidth },
      );
    } else {
      if (!link) throw Error('Reconnect the printer in Settings.');
      await link.send(escPos(receipt));
    }
  } finally {
    update({ busy: false });
  }
}

function browserPrint(receipt: Receipt) {
  const paper = document.createElement('pre');
  paper.id = 'counter-receipt';
  paper.className = 'thermal-paper';
  paper.dataset.width = receipt.settings.thermalPaperWidth;
  paper.textContent = receiptText(receipt);
  const style = document.createElement('style');
  style.textContent = '@page { margin: 0; }';
  document.head.append(style);
  document.body.append(paper);
  try {
    window.print();
  } finally {
    paper.remove();
    style.remove();
  }
}

export function printReceipt(receipt: Receipt) {
  if (printerState().mode === 'browser') return browserPrint(receipt);
  const owner = session();
  sendDirect(receipt)
    .then(() => toast.success('Receipt sent to printer.'))
    .catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : 'Print failed.', {
        description: 'Check the printer before printing another copy.',
        duration: 12000,
        action: {
          label: 'Browser print',
          onClick: () => {
            if (owner === session()) browserPrint(receipt);
          },
        },
      });
    });
}
