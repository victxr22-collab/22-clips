# Trains the net on seeds 1-4 (plus gj.bin: shapes cut from game footage that aren't scores), tests on seed 100, writes app/digits-net.js
import numpy as np,base64,json
from sklearn.neural_network import MLPClassifier
r=lambda s:(np.fromfile(f'g{s}.bin','u1').reshape(-1,320),np.fromfile(f'l{s}.bin','u1'))
P=[r(s) for s in(1,2,3,4)];J=np.fromfile('gj.bin','u1').reshape(-1,320);print(len(J))
X=np.concatenate([p[0] for p in P]+[J]).astype('f4')/255;y=np.concatenate([p[1] for p in P]+[np.full(len(J),10)])
rng=np.random.default_rng(0);k=rng.permutation(len(X))[:220000]
m=MLPClassifier((64,),alpha=1e-4,batch_size=512,max_iter=14,learning_rate_init=2e-3,random_state=0).fit(X[k],y[k])
V,l=r(100);V=V/255.
data=b'';sc=[]
for W,B in zip(m.coefs_,m.intercepts_):
    for a in(W.T,B):
        s=float(np.abs(a).max()/127);sc.append(round(s,8));data+=np.round(a/s).astype('i1').tobytes()
p=m.predict(V);print('held-out fonts',(p==l).mean());d=l<10
print('digit recall',(p==l)[d].mean(),'letters as digit',(p[~d]<10).mean())
for a in range(10):print(a,(p[l==a]==a).mean().round(3),end=' ')
open('../../app/digits-net.js','w').write("// Weights of the small digit reader in digits.js (trained on 80 open fonts, see tools/digits). Generated, don't edit.\n(function (root) {\n  const o = "+json.dumps({'dims':[320,64,11],'scale':sc,'data':base64.b64encode(data).decode()})+";\n  if (typeof module !== 'undefined' && module.exports) module.exports = o; else root.DIGITS_NET = o;\n})(this);\n")
