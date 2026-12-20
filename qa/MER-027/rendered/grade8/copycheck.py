import http.client
c=http.client.HTTPConnection('127.0.0.1',5174,timeout=40)
c.request('GET','/')
r=c.getresponse()
html=r.read().decode()
print(r.status)
for t in ['Signup paused','Check availability','When signups reopen','Join the access list while paid signup is paused.','Start the 7-day free trial','Continue to secure checkout']:
 print(t,html.count(t))
