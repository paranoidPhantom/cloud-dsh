import { useState, type ReactNode } from 'react';
import { Button } from './ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle, DialogTrigger } from './ui/dialog';
import type { Command } from '@/lib/schema';

export type Save = (command: Command) => Promise<void>;

export function Form({ children, submit }: {
  children: ReactNode;
  submit: (data: FormData) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  return <form onSubmit={async event => {
    event.preventDefault();
    setError('');
    setPending(true);
    try { await submit(new FormData(event.currentTarget)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); }
    finally { setPending(false); }
  }}>
    <fieldset disabled={pending} className="grid min-w-0 gap-4 disabled:opacity-60">
      {children}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </fieldset>
  </form>;
}

export function Editor({ trigger, title, description, children, submit, action = 'Save', destructive }: {
  trigger: ReactNode; title: string; description: string; children?: ReactNode;
  submit: (data: FormData) => Promise<void>; action?: string; destructive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>{trigger}</DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogTitle className="pr-6 break-all">{title}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
      <Form submit={async data => { await submit(data); setOpen(false); }}>
        {children}
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" type="button">Cancel</Button></DialogClose>
          <Button variant={destructive ? 'destructive' : 'default'}>{action}</Button>
        </DialogFooter>
      </Form>
    </DialogContent>
  </Dialog>;
}
