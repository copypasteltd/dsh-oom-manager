import React from 'react';
import {createRoot} from 'react-dom/client';
import {createPanel} from '../src/client/panel.mjs';
const Panel=createPanel(React);
const locale=new URL(location.href).searchParams.get('lang')||'zh-CN';
const root=createRoot(document.getElementById('app'));
const service={async call(method,payload={}){const response=await fetch('/preview-api/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});const result=await response.json();if(!result.ok){const e=new Error(result.error.message);e.code=result.error.code;throw e;}return result.value;}};
root.render(React.createElement(Panel,{service,initialLocale:locale}));
