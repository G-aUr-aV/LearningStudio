import React,{useEffect,useState} from 'react';
import {BookOpenIcon,LockKeyIcon,ArrowRightIcon,EyeIcon,EyeSlashIcon} from '@phosphor-icons/react';
import {api} from './api.js';
import {Notice,Spinner} from './ui.jsx';

function Passphrase({label,value,onChange,confirm=false,current=false,visible,describedBy}){
  return <label className="field-label">{label}<input type={visible?'text':'password'} autoComplete={current?'current-password':'new-password'} value={value} onChange={e=>onChange(e.target.value)} minLength={current?undefined:14} maxLength={256} required spellCheck={false} autoCapitalize="none" aria-describedby={describedBy}/></label>;
}
export default function AccessGate({children}){
  const [status,setStatus]=useState(null),[pair,setPair]=useState(null),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[visible,setVisible]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const refresh=()=>{setError('');return api('/api/access').then(setStatus).catch(e=>{setError(e.message);});};
  useEffect(()=>{refresh();const locked=()=>{setPassword('');setConfirm('');setPair(null);setStatus(s=>({...s,authenticated:false}));};window.addEventListener('studio:locked',locked);return()=>window.removeEventListener('studio:locked',locked);},[]);
  useEffect(()=>{if(!status?.required||status.configured||status.authenticated)return;api('/api/access/pair').then(value=>{if(value.status!=='expired')setPair(value);}).catch(()=>{});},[status?.configured,status?.required]);
  useEffect(()=>{if(pair?.status!=='pending')return;let active=true;const timer=setTimeout(()=>api('/api/access/pair').then(value=>{if(active)setPair(value);}).catch(e=>{if(active)setError(e.message);}),2000);return()=>{active=false;clearTimeout(timer);};},[pair]);
  if(status?.authenticated)return children;
  const perform=async action=>{setBusy(true);setError('');try{
    if(action==='pair'){setPair(await api('/api/access/pair',{method:'POST',body:{}}));return;}
    if(action==='setup'&&password!==confirm){setError('The two passphrases need to match.');return;}
    setStatus(await api('/api/access/'+action,{method:'POST',body:{passphrase:password}}));setPassword('');setConfirm('');
  }catch(e){setError(e.message);if(e.code==='access_setup_closed')await refresh();}finally{setBusy(false);}};
  const setup=pair?.status==='approved';
  return <main className="access-page"><div className="access-brand"><BookOpenIcon size={26}/><span>Learning Studio</span></div><section className="access-card" aria-labelledby="access-heading"><span className="access-symbol"><LockKeyIcon size={28}/></span><p className="eyebrow">YOUR PERSONAL LEARNING SPACE</p><h1 id="access-heading">{!status?'A moment of quiet.':status.configured?'Welcome back.':setup?'Make it yours.':'A private place to learn.'}</h1>
    {!status?<>{error?<Notice error>{error}<button className="text-button" onClick={refresh}>Try again</button></Notice>:<Spinner label="Checking access…"/>}</>:<>
    <p className="access-description">{status.configured?'Unlock your guides and pick up where you left off.':setup?'Create your owner passphrase. You’ll use it to open this library on your devices.':'Pair this browser with your server once, then choose your own passphrase.'}</p>
    {error&&<Notice error>{error}</Notice>}
    {status.configured||setup?<form onSubmit={e=>{e.preventDefault();perform(status.configured?'login':'setup');}}>
      <Passphrase label={setup?'Choose a passphrase':'Your passphrase'} value={password} onChange={setPassword} current={!setup} visible={visible} describedBy="passphrase-hint"/>
      {setup&&<Passphrase label="Confirm passphrase" value={confirm} onChange={setConfirm} confirm visible={visible}/>}
      <div className="access-password-tools"><small id="passphrase-hint">{setup?'14 characters or more. A few memorable words work well.':'This browser stays signed in for 30 days.'}</small><button type="button" className="text-button" aria-pressed={visible} onClick={()=>setVisible(v=>!v)}>{visible?<EyeSlashIcon/>:<EyeIcon/>}{visible?'Hide':'Show'}</button></div>
      <button className="button primary access-submit" disabled={busy}>{busy?'Opening…':setup?'Create passphrase & enter':'Unlock Learning Studio'}<ArrowRightIcon/></button>
      {status.configured&&<p className="field-hint">Forgot it? Your server operator can reset access while preserving your library.</p>}
    </form>:pair?.status==='pending'?<div className="access-pair" aria-live="polite"><p>Send this pairing code to Codex in your current chat:</p><code aria-label="Browser pairing code">{pair.code}</code><p className="field-hint">Waiting for server approval. This code expires in 10 minutes. Choose your passphrase here after approval.</p><Spinner label="Waiting for approval…"/>{error&&<button className="text-button" onClick={()=>api('/api/access/pair').then(value=>{setPair(value);setError('');}).catch(e=>setError(e.message))}>Check approval again</button>}</div>:<><button className="button primary access-submit" onClick={()=>perform('pair')} disabled={busy}>{busy?'Preparing…':'Pair this browser'}<ArrowRightIcon/></button>{pair?.status==='expired'&&<p role="status" className="field-hint">That code expired. Start a fresh pairing request.</p>}</>}
    </>}
    <p className="access-footnote">One owner. Your guides, notes and progress, together.</p></section><p className="access-bottom">A little curiosity goes a long way.</p></main>;
}

export function AccessSettings(){
  const [status,setStatus]=useState(null),[changing,setChanging]=useState(false),[current,setCurrent]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{api('/api/access').then(setStatus).catch(()=>{});},[]);
  if(!status?.required)return null;
  const change=async e=>{e.preventDefault();setBusy(true);setMessage('');try{if(password!==confirm)throw new Error('The two passphrases need to match.');await api('/api/access/passphrase',{method:'POST',body:{current,passphrase:password}});setCurrent('');setPassword('');setConfirm('');setChanging(false);setMessage('Passphrase updated. Other browsers have been signed out.');}catch(error){setMessage(error.message);}finally{setBusy(false);}};
  return <section className="access-settings"><h3 className="settings-heading">Library access</h3><p className="field-hint">Passphrase protected. This browser stays signed in for 30 days. Signing out here keeps your ChatGPT connection and saved guides.</p>{message&&<p role="status" className="field-hint">{message}</p>}{changing?<form onSubmit={change}><Passphrase label="Current passphrase" current value={current} onChange={setCurrent}/><Passphrase label="New passphrase" value={password} onChange={setPassword}/><Passphrase label="Confirm new passphrase" value={confirm} onChange={setConfirm} confirm/><div className="modal-actions"><button type="button" className="button secondary" onClick={()=>{setChanging(false);setCurrent('');setPassword('');setConfirm('');}}>Cancel</button><button className="button primary" disabled={busy}>Save passphrase</button></div></form>:<div className="access-settings-actions"><button className="button secondary" onClick={()=>setChanging(true)}>Change passphrase</button><button className="button secondary" onClick={async()=>{try{await api('/api/access/logout',{method:'POST',body:{}});window.location.reload();}catch(error){setMessage(error.message);}}}>Sign out of this browser</button></div>}</section>;
}
