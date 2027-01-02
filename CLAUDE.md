# Instruções do projeto Sistema Shiai

## Memória compartilhada (AI brain)
- Antes de começar, leia `00 - Entrada das IAs.md` na pasta AI brain do workspace e siga o que ela pede. Consulte as notas do Sistema Shiai, as decisões e o fluxo de desenvolvimento.
- Ao concluir uma alteração relevante, atualize a nota do projeto no AI brain: data, o que mudou, por quê, o que falta e o commit ou a conversa.
- Se não tiver acesso à pasta AI brain, avise antes de continuar.
- Nunca copie notas ou dados pessoais do AI brain para este repositório.

## Forma de trabalhar
- Trabalhe na branch `development`.
- Preserve as funcionalidades existentes e evite refatorações sem relação com o pedido.
- Não altere a lógica de sorteio, chaveamento, distribuição, pontuação, classificação ou correção de resultados sem pedido explícito.
- Testes locais de lógica não garantem o funcionamento com Firestore ou no celular: diga o que não foi testado.
