import { useState } from 'react';
import type { BrowserState } from '../shared/browser';
import type { Send } from './pages';

export function ProfilesPanel({profiles,send}:{profiles: NonNullable<BrowserState['profiles']>;send:Send}) {
  const [edit,setEdit]=useState('');
  const [name,setName]=useState('');
  const [avatar,setAvatar]=useState('');
  const [archived,setArchived]=useState(false);
  const reset=()=>{setEdit('');setName('');setAvatar('');};
  return <section className="profile-controls">
    <h2>Local profiles</h2>
    <p>Switching restarts ZOVIK. Archiving hides a profile and keeps its files.</p>
    {profiles.rows.filter(row=>!row.archived || archived || row.id===profiles.current).map(row=>
      <div className="local-profile" key={row.id}>
        <span className="profile-avatar">{row.avatar}</span>
        <strong>{row.name}{row.id===profiles.current?' (current)':''}</strong>
        {!row.archived && <button type="button" className="secondary" onClick={()=>{setEdit(row.id);setName(row.name);setAvatar(row.avatar);}}>Edit</button>}
        {!row.archived && row.id!==profiles.current && <button className="secondary" onClick={()=>void send('profileSwitch',row.id)}>Switch</button>}
        {row.id!=='profile' && row.id!==profiles.current && <button className="secondary" onClick={()=>void send('profileArchive',row.id)}>{row.archived?'Restore':'Archive'}</button>}
      </div>)}
    <form className="local-profile" onSubmit={async event=>{
      event.preventDefault();
      if(await send('profileSave',edit,name,avatar || 'Z'))reset();
    }}>
      <input aria-label="Profile name" required maxLength={40} placeholder="Profile name" value={name} onChange={event=>setName(event.target.value)}/>
      <input aria-label="Avatar initials" maxLength={2} placeholder="Z" value={avatar} onChange={event=>setAvatar(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''))}/>
      <button className="secondary" type="submit" disabled={!name.trim()}>{edit?'Save changes':'Create profile'}</button>
      {edit && <button className="secondary" type="button" onClick={reset}>Cancel</button>}
    </form>
    <div className="form-actions">
      <button className="secondary" onClick={()=>void send('private')}>Open guest window</button>
      {profiles.rows.some(row=>row.archived) && <button className="secondary" onClick={()=>setArchived(!archived)}>{archived?'Hide archived':'Show archived'}</button>}
      {profiles.registration && <button className="secondary" onClick={()=>void send('defaultApps')}>Choose default apps in Windows</button>}
    </div>
    <p>For saved passwords, open Shield on an HTTPS sign-in page with extensions disabled.</p>
  </section>;
}

export function LoginPanel({site,send}:{site:NonNullable<BrowserState['logins']>;send:Send}) {
  const [username,setUsername]=useState('');
  return <section className="profile-controls">
    <h2>Passwords</h2>
    <p>Windows protects saved logins for {site.origin}. Fill only on a site you trust. The site can read the filled fields.</p>
    {site.accounts.map(account=><div key={account} className="local-profile">
      <strong>{account}</strong>
      <button className="secondary" onClick={()=>void send('loginFill',site.origin,account)}>Fill</button>
      <button className="secondary" onClick={()=>setUsername(account)}>Change password</button>
      <button className="secondary" onClick={()=>void send('loginForget',site.origin,account)}>Delete</button>
    </div>)}
    <form className="local-profile" autoComplete="off" onSubmit={async event=>{
      event.preventDefault();
      const secret=event.currentTarget.elements.namedItem('secret') as HTMLInputElement;
      const pending=send('loginSave',site.origin,username,secret.value);
      secret.value='';
      if(await pending)setUsername('');
    }}>
      <input required spellCheck={false} autoComplete="off" aria-label="Username" placeholder="Username" maxLength={254} value={username} onChange={event=>setUsername(event.target.value)}/>
      <input required name="secret" type="password" autoComplete="new-password" aria-label="Password" placeholder="Password" maxLength={1024}/>
      <button type="submit" className="secondary">{site.accounts.includes(username)?'Replace password':'Save login'}</button>
    </form>
  </section>;
}
