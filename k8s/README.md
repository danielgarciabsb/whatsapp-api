# WhatsApp API em Kubernetes

Execute os comandos na raiz do repositório, com o contexto e o namespace de destino selecionados. Cada instalação usa uma única réplica e um único PVC `session-whatsapp-0`. Escolha **StatefulSet** (padrão) ou **Deployment**. Aplicar o diretório inteiro criaria ambos e incluiria os exemplos de PV e Secret.

**Já tem um StatefulSet ou Deployment chamado `whatsapp`?** Siga primeiro a [migração](#migração-do-controlador-anterior).

## Primeira instalação

1. Confirme o destino com `kubectl config current-context`, `kubectl config view --minify -o 'jsonpath={..namespace}'` (vazio significa `default`) e `kubectl get pvc`. Use um namespace por instalação. Confirme a StorageClass predefinida com `kubectl get storageclass`. O volume precisa de bloqueios SQLite e escrita pelo UID ou grupo 1000. Ajuste os 10 GiB em [pvc.yaml](pvc.yaml) antes de criar o PVC. Para armazenamento estático, consulte [PV local](#pv-local).
2. Construa a imagem e disponibilize-a aos nós. Em Minikube, use os comandos abaixo. Em kind, use `kind load docker-image whatsapp-api:1.0.0`. Num cluster remoto, indique a imagem do seu registo no controlador escolhido.
3. Reveja os valores do [ConfigMap](configmap.yaml), incluindo o fuso horário e as origens permitidas para webhooks. `READ_CONCURRENCY` é independente de `SEND_CONCURRENCY` no ConfigMap.

```sh
docker build -t whatsapp-api:1.0.0 .
minikube image load whatsapp-api:1.0.0
```

Crie o Secret apenas se estiver ausente. Em Bash com Node.js 22, o comando seguinte usa `API_TOKEN` do ambiente ou de `.env` e envia o valor pela entrada padrão. Desative o rastreio de comandos e mantenha o Secret real fora dos ficheiros do projeto. [secrets.example.yaml](secrets.example.yaml) ilustra apenas a estrutura.

```bash
(
  set +x
  set -e
  token=$(node --env-file-if-exists=.env -e '
    const value = process.env.API_TOKEN || ""
    if (!/^[A-Za-z0-9._~-]{32,256}$/.test(value)) process.exit(1)
    process.stdout.write(value)')
  printf %s "$token" | kubectl create secret generic whatsapp-api --from-file=API_TOKEN=/dev/stdin
)
```

O Kustomize instala o PVC dinâmico, o ConfigMap, os dois serviços e o StatefulSet. O serviço headless `whatsapp-api-headless` assegura a identidade de rede do pod. O serviço `whatsapp-api` é interno (ClusterIP).

```sh
kubectl kustomize k8s
kubectl apply --dry-run=server -k k8s
kubectl apply -k k8s
kubectl rollout status statefulset/whatsapp-api
kubectl get pvc session-whatsapp-0
kubectl port-forward service/whatsapp-api 3000:3000
```

Abra [o painel](http://localhost:3000). As sondas `/health/live` e `/health/ready` verificam o processo e a disponibilidade das bases mesmo antes de associar a conta. O pod tem 30 segundos para encerrar. A raiz é só de leitura, com dados persistentes em `/app/data` e ficheiros temporários em `/tmp`.

## Acesso via NodePort

Aplique o [Service NodePort opcional](service.nodeport.example.yaml) no mesmo namespace da aplicação.

```sh
kubectl apply -f k8s/service.nodeport.example.yaml
kubectl get service whatsapp-api-nodeport
```

Aceda ao painel e à API em `http://<IP-do-nó>:30300`. O IP e a porta precisam de estar acessíveis a partir da sua rede. Se a porta 30300 já estiver ocupada, escolha outra dentro do intervalo NodePort do cluster. Restrinja o acesso por firewall a redes de confiança, pois o Service expõe HTTP.

## Migração do controlador anterior

A nova instalação usa o controlador `whatsapp-api` e monta o PVC existente `session-whatsapp-0`, incluindo nas instalações antigas em que o StatefulSet criava o PVC com `volumeClaimTemplates`.

1. Confirme que o PVC está em estado `Bound` e registe o nome do PV. Se o controlador anterior for um StatefulSet, verifique com `kubectl get sts whatsapp -o yaml` que a política de retenção do PVC está ausente ou em `Retain` tanto para redução de réplicas como para eliminação. Se estiver em `Delete`, altere-a para `Retain` e confirme a alteração antes de continuar.
2. Disponibilize a nova imagem e confirme que o Secret `whatsapp-api` já existe. Pare os envios, reduza o controlador anterior a zero, aguarde a saída dos pods e faça uma [cópia de segurança](#cópia-de-segurança-e-restauro).
3. Elimine o controlador anterior e aplique os novos recursos no mesmo namespace. O exemplo assume um StatefulSet. Se usa Deployment, selecione `deployment` como tipo de controlador, confirme a saída dos pods antigos com `kubectl get pods` e aplique `k8s/deployment.yaml` em vez de `k8s/statefulset.yaml`. O PVC existente é reutilizado com o tamanho original.

```sh
kubectl scale statefulset/whatsapp --replicas=0
kubectl wait --for=delete pod/whatsapp-0 --timeout=120s
# Faça a cópia com a aplicação parada antes de prosseguir.
kubectl delete statefulset/whatsapp
kubectl get pvc session-whatsapp-0
kubectl apply -f k8s/configmap.yaml -f k8s/service.yaml -f k8s/statefulset.yaml
kubectl rollout status statefulset/whatsapp-api
kubectl get pvc session-whatsapp-0
```

Atualize os clientes do serviço `whatsapp` para `whatsapp-api`.

Confirme o mesmo PV e os dados em **Configurações → Armazenamento** e no histórico. Antes de usar `apply -k` nas atualizações, alinhe o tamanho em `pvc.yaml` com o pedido real ou execute a expansão.

## Expansão sem apagar o PVC

Faça uma cópia e confirme `ALLOWVOLUMEEXPANSION=true` na StorageClass do PVC. Se o fornecedor permitir expansão, aumente o pedido de 1 para 10 GiB e acompanhe os eventos.

```sh
kubectl get pvc session-whatsapp-0
kubectl get storageclass
kubectl patch pvc session-whatsapp-0 --type=merge -p '{"spec":{"resources":{"requests":{"storage":"10Gi"}}}}'
kubectl describe pvc session-whatsapp-0
```

Se aparecer `FileSystemResizePending`, siga as indicações do fornecedor para remontar o volume, por exemplo com `kubectl rollout restart statefulset/whatsapp-api`. Confirme a capacidade no PVC. O painel mostra o sistema de ficheiros real, que pode ser maior em volumes sem quota. Nunca reduza o pedido nem apague o PVC para o expandir. Se a classe impedir a expansão, mantenha o pedido atual ou restaure uma cópia num volume maior independente com a instância original parada.

## Atualização e mudança de controlador

Use uma etiqueta nova para cada versão. Atualize `image`, aplique `kubectl apply -k k8s` e aguarde `kubectl rollout status statefulset/whatsapp-api`. Se apenas o ConfigMap ou Secret mudou, execute também `kubectl rollout restart statefulset/whatsapp-api` para recarregar o ambiente. Preserve o PVC e o Secret ao atualizar.

Para instalar o **Deployment** de raiz, crie o Secret e aplique apenas `kubectl apply -f k8s/configmap.yaml -f k8s/service.yaml -f k8s/pvc.yaml -f k8s/deployment.yaml`. Nas atualizações deste modo use os mesmos ficheiros e `kubectl rollout status deployment/whatsapp-api`.

Para mudar do StatefulSet para o Deployment com o mesmo PVC, pare primeiro o controlador atual e aguarde a saída do pod.

```sh
kubectl scale statefulset/whatsapp-api --replicas=0
kubectl wait --for=delete pod -l app.kubernetes.io/name=whatsapp-api --timeout=120s
kubectl delete statefulset/whatsapp-api
kubectl apply -f k8s/deployment.yaml
kubectl rollout status deployment/whatsapp-api
```

Para voltar, troque `statefulset` e `deployment` na sequência. Mantenha uma réplica mesmo com `ReadWriteOnce`, que limita nós e permite vários pods no mesmo nó. A estratégia `Recreate` do Deployment, a antiafinidade e os bloqueios de instância SQLite ajudam a evitar escritores simultâneos.

## PV local

Antes da primeira instalação, prepare no nó um diretório dedicado, por exemplo `sudo install -d -o 1000 -g 1000 -m 0700 /srv/whatsapp/data`. Substitua `worker-exemplo` em [pv.yaml](pv.yaml) pelo valor de `kubernetes.io/hostname` desse nó e confirme o caminho e a capacidade. Em `pvc.yaml`, dentro de `spec`, defina `storageClassName: ""` e `volumeName: whatsapp-local`. Aplique `kubectl apply -f k8s/pv.yaml` e prossiga com a instalação. O pod depende desse nó. A política `Retain` preserva os dados após a libertação do PV e exige recuperação manual.

## Cópia de segurança e restauro

Suspenda novos envios e aguarde a conclusão dos pendentes. Reduza o controlador a zero e espere pelo fim do pod. Use um snapshot consistente do fornecedor ou monte o PVC num pod de manutenção temporário. O exemplo usa a imagem da aplicação sem iniciar o servidor.

```sh
kubectl run whatsapp-api-copy --image=whatsapp-api:1.0.0 --restart=Never \
  --overrides='{"spec":{"automountServiceAccountToken":false,"securityContext":{"runAsUser":1000,"runAsGroup":1000,"fsGroup":1000},"volumes":[{"name":"session","persistentVolumeClaim":{"claimName":"session-whatsapp-0"}}],"containers":[{"name":"copy","image":"whatsapp-api:1.0.0","command":["sleep","3600"],"volumeMounts":[{"name":"session","mountPath":"/app/data"}]}]}}'
kubectl wait --for=condition=Ready pod/whatsapp-api-copy --timeout=120s
umask 077
backup=$(mktemp "$HOME/whatsapp-backup.XXXXXXXX")
kubectl exec whatsapp-api-copy -- tar -C /app/data -cf - . > "$backup" && tar -tf "$backup" >/dev/null
```

Proteja e cifre a cópia fora do repositório. Inclua qualquer cache externo em separado. Preserve os ficheiros ocultos, chaves auxiliares, WAL e SHM. Antes de restaurar, guarde os dados atuais e reveja os [riscos de repetir envios](../docs/sistema.md#dados-e-continuidade). Use um volume de destino vazio e um arquivo de confiança. Com o pod de manutenção ligado ao destino, execute `kubectl exec -i whatsapp-api-copy -- tar -C /app/data --no-same-owner -xf - < "$backup"`.

Remova o pod com `kubectl delete pod whatsapp-api-copy` antes de retomar a única instância com `kubectl scale statefulset/whatsapp-api --replicas=1`. Confirme a sonda de prontidão, a conta, o histórico e as conversas. Uma sessão revogada requer nova associação.

## Mudar entre execução local, Compose e Kubernetes

Os três ambientes têm volumes independentes com a mesma estrutura. Pare a origem e o destino, copie todo o conteúdo de `data/` para a raiz do volume de destino e garanta escrita pelo utilizador do processo. Use o mesmo projeto Compose para encontrar o volume nomeado `session`. Em Bash, para criar uma cópia local ou do Compose, use um novo caminho protegido em `$backup` como acima.

```sh
# Origem local
tar -C data -cf "$backup" .
# Ou origem Compose, após docker compose stop
docker compose run --rm -T --no-deps whatsapp-api tar -C /app/data -cf - . > "$backup"
```

Para restaurar num diretório local vazio use `tar -C data --no-same-owner -xf "$backup"`. Num volume Compose vazio use `docker compose run --rm -T --no-deps whatsapp-api tar -C /app/data --no-same-owner -xf - < "$backup"`. Configure o token no destino em separado. Inicie apenas o destino e mantenha a origem parada.
