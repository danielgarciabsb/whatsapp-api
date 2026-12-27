# Regras do repositório

- Nunca inclua em commits ou envie ao GitHub credenciais do utilizador ou material de autenticação que permita ligar à sua conta do WhatsApp. Isso inclui ficheiros `.env` com valores reais, tokens, chaves privadas, códigos de emparelhamento, códigos QR de autenticação e ficheiros ou bases de dados de sessão do WhatsApp, incluindo os de `data/`.
- Antes de fazer push, verifique os ficheiros rastreados e todos os commits a enviar. Se encontrar credenciais ou dados de sessão, interrompa o push e remova-os dos commits a enviar. Um commit posterior que apague esses dados deixa-os no histórico anterior.
- Mantenha os dados de autenticação apenas no ambiente local. Use valores fictícios em exemplos, testes e documentação e preserve as exclusões do `.gitignore`.
