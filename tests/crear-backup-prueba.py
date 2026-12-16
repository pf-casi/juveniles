import json, os
d = '/tmp/backup-test/2026-01-01'
os.makedirs(d, exist_ok=True)

json.dump([
  {'id':'ses_m17_1','categoria':'M17','tipo':'campo','semana':1,'orden':1,'nombre':'Sesion M17','publicado':True,'origen':'importacion'},
  {'id':'ses_ps_1', 'categoria':'PS', 'tipo':'campo','semana':1,'orden':1,'nombre':'Sesion PS', 'publicado':True,'origen':'importacion'},
  {'id':'ses_m14_1','categoria':'M14','tipo':'campo','semana':1,'orden':1,'nombre':'Sesion M14','publicado':True,'origen':'importacion'},
], open(d+'/sesiones.json','w'))

json.dump([
  {'id':'ses_m17_1_aabbcc','sesionId':'ses_m17_1','categoria':'M17','tipo':'campo','semana':1,'orden':1,'nombre':'Test','apellido':'User','email':'test@test.com','ts':{'_seconds':1700000000,'_nanoseconds':0}},
  {'id':'ses_ps_1_ddeeff', 'sesionId':'ses_ps_1', 'categoria':'PS', 'tipo':'campo','semana':1,'orden':1,'nombre':'Test','apellido':'User','email':'test@test.com','ts':{'_seconds':1700000001,'_nanoseconds':0}},
], open(d+'/registros.json','w'))

json.dump([
  {'id':'M17_1','categoria':'M17','n':1,'inicio':'2026-12-01'},
], open(d+'/semanas.json','w'))

json.dump([
  {'id':'M17','tipo':'campo','titulo':'Tabla test','columnas':['A','B'],'filas':[['1','2']]},
], open(d+'/tablas.json','w'))

print('Backup de prueba creado en', d)
