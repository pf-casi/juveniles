// render.js – lógica compartida de tarjetas de sesión
// Usada por index.html (vista chicos) y cargar.html (vista previa del PF)

export var ICON = {
  run: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  gym: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6M7 6v12M17 6v12M20 9v6M7 12h10"/></svg>',
  up:  '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
  dn:  '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  play:'<svg class="i" style="width:14px;height:14px" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>'
};

export function esc(s){
  return String(s==null?"":s).replace(/[&<>"]/g,function(c){
    return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];
  });
}

function sinParen(d){ return String(d||"").replace(/\s*\([^)]*\)/g,"").trim(); }
function cap(t){ t=String(t||"").toLowerCase(); return t.charAt(0).toUpperCase()+t.slice(1); }

// Devuelve el resumen de la tarjeta cerrada: manual si existe, automático si no.
export function resumen(ses){
  if(ses.resumen && ses.resumen.trim()) return ses.resumen.trim();
  return resumenAuto(ses);
}
function resumenAuto(ses){
  var B=ses.bloques||[], txt="";
  if(!B.length) return "";
  var pr=B.filter(function(b){ return /PRINCIPAL/i.test(b.titulo||""); })[0];
  if(pr){
    var ex=pr.ejercicios||[];
    if(!ex.length) return "";
    var mismo=ex.every(function(e){ return (e.nombre||"")===(ex[0].nombre||""); });
    if(mismo){
      var ds=ex.map(function(e){ return sinParen(e.nombre ? e.dosis : (e.dosis||"")); }).join(" · ");
      txt=(ex[0].nombre && ex[0].nombre!==ses.nombre) ? ex[0].nombre+": "+ds : ds;
    } else {
      txt=ex.slice(0,2).map(function(e){
        return e.nombre ? e.nombre+" · "+sinParen(e.dosis) : sinParen(e.dosis);
      }).join(" · ");
    }
  } else {
    var gen=B.every(function(b){ var t=b.titulo||""; return t===""||/^BLOQUE\b/i.test(t); });
    if(gen){
      txt=B.filter(function(b){ return !/CALOR|CALMA/i.test(b.titulo||""); })
           .map(function(b){ var e=(b.ejercicios||[])[0]; if(!e) return ""; return e.nombre||sinParen(e.dosis); })
           .filter(Boolean).join(" · ");
    } else {
      var vis=[];
      B.forEach(function(b){ var t=cap((b.titulo||"").split(" · ")[0]); if(t && vis.indexOf(t)<0) vis.push(t); });
      txt=vis.join(" · ");
    }
  }
  return txt.length>80 ? txt.slice(0,78).trim()+"…" : txt;
}

// Renderiza el detalle de una sesión (el interior del acordeón)
// tipo: "campo" | "gym"
// opts: { mostrarBoton: bool, hecha: bool, id: {nombre} | null, asking: bool, err: "" }
export function renderDetalle(ses, tipo, opts){
  opts=opts||{};
  var h='<div class="det">';
  (ses.bloques||[]).forEach(function(b){
    h+='<div class="bt">'+esc(b.titulo||"")+'</div>';
    if(b.nota) h+='<div class="bn">'+esc(b.nota)+'</div>';
    (b.ejercicios||[]).forEach(function(e){
      var tieneNombreEj=e.nombre&&e.nombre.trim()!=="";
      h+='<div class="ex"><div class="tx">';
      if(tieneNombreEj){
        h+='<div class="en">'+esc(e.nombre)+'</div>';
        if(e.dosis) h+='<div class="ed">'+esc(e.dosis)+'</div>';
      } else {
        if(e.dosis) h+='<div class="ed">'+esc(e.dosis)+'</div>';
      }
      if(e.nota) h+='<div class="eo">'+esc(e.nota)+'</div>';
      h+='</div>';
      if(e.video) h+='<a class="vid" href="'+esc(e.video)+'" target="_blank" rel="noopener noreferrer">'+ICON.play+'Video</a>';
      h+='</div>';
    });
  });
  if(opts.mostrarBoton){
    if(opts.hecha){
      h+='<button class="mk" disabled>Sesión registrada</button>';
    } else if(opts.asking){
      h+='<div class="fm"><b>Completá tus datos (te los pedimos una sola vez)</b>'+
        '<label>Nombre<input id="fn" autocomplete="given-name" value="'+esc((opts.f&&opts.f.n)||"")+'"></label>'+
        '<label>Apellido<input id="fa" autocomplete="family-name" value="'+esc((opts.f&&opts.f.a)||"")+'"></label>'+
        '<label>Mail<input id="fe" type="email" autocomplete="email" value="'+esc((opts.f&&opts.f.m)||"")+'"></label>'+
        '<div class="er" role="alert">'+esc(opts.err||"")+'</div>'+
        '<div class="idt">Lo usan tus PF para ver tu cumplimiento.</div>'+
        '<button class="mk" data-confirm>Confirmar</button></div>';
    } else {
      h+='<button class="mk" data-mark>Marcar como hecha</button>';
      if(opts.id) h+='<div class="idt">Se registra como '+esc(opts.id.nombre)+
        ' · <button data-act="noyo">¿No sos vos?</button></div>';
    }
  }
  h+='</div>';
  return h;
}

// Renderiza la tarjeta completa de una sesión (cerrada + detalle si está abierta)
// abierta: bool, hecha: bool, indice: number, tipo: "campo"|"gym"
export function renderTarjeta(ses, indice, tipo, abierta, opts){
  var etq=(tipo==="gym"?"DÍA ":"SESIÓN ")+(ses.orden||indice+1);
  if(ses.libre){
    return '<div class="card libre"><div class="top" style="cursor:default"><span class="l">'+
      '<span class="n">'+esc(etq)+'</span>'+
      '<div class="nm cond">'+esc(ses.motivo||"Libre")+'</div>'+
    '</span></div></div>';
  }
  var tieneNombre=ses.nombre&&ses.nombre.trim()!=="";
  var h='<div class="card'+(abierta?" op":"")+'">'+
    '<button class="top" data-i="'+indice+'" aria-expanded="'+abierta+'"><span class="l">'+
      (tieneNombre ? '<span class="n">'+esc(etq)+'</span><div class="nm cond">'+esc(ses.nombre)+'</div>' : '<div class="nm cond">'+esc(etq)+'</div>')+
      (tieneNombre ? '<div class="sum">'+esc(resumen(ses))+'</div>' : "")+
    '</span>'+
    '<span class="rt">'+((opts&&opts.hecha)?'<span class="ok">Hecha</span>':"")+
      (abierta?ICON.up:ICON.dn)+
    '</span></button>';
  if(abierta) h+=renderDetalle(ses, tipo, opts||{});
  h+='</div>';
  return h;
}
