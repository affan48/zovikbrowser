
import type { ComponentProps } from 'react';
import { Globe2, LoaderCircle } from 'lucide-react';
import type { TabState } from '../shared/browser';

export function IconButton({ title, children, className = '', ...props }: ComponentProps<'button'> & { title: string }) {
  return <button type="button" className={'icon-button ' + className} title={title} aria-label={title} {...props}>{children}</button>;
}

export function TabIcon({ tab }: { tab: TabState }) {
  if (tab.loading) return <LoaderCircle className="spin tab-icon" size={15} aria-label="Loading" />;
  if (tab.favicon) return <img className="tab-icon" width="15" height="15" src={tab.favicon} alt="" />;
  return <Globe2 className="tab-icon" size={15} aria-hidden="true" />;
}
