# Contribuer à Estima

Merci de l'intérêt porté à **Estima** ! Les contributions (corrections, améliorations du moteur de valorisation, tests, documentation) sont les bienvenues.

## Prérequis

- Node.js 20 ou plus récent
- npm

## Installation locale

```bash
git clone https://github.com/christianSebu/Estima.git
cd Estima
npm install
cp .env.example .env
```

## Vérifications avant toute Pull Request

Assurez-vous que l'ensemble des vérifications passe localement :

```bash
npm test
npm run lint
npm run build
```

### Évolution de l'algorithme de valorisation

Si vous modifiez la sélection des comparables, la pondération, la réindexation ou les ajustements :

1. Ajoutez des tests unitaires couvrant les cas nominaux et les cas limites.
2. Mesurez l'impact sur la précision via le backtest (`npm run backtest -- --limit 1000`) et documentez les résultats avant/après dans [docs/backtest.md](./docs/backtest.md).
3. Évitez tout coefficient empirique non documenté ou non justifié par le backtest.

## Licence

En soumettant une contribution, vous acceptez qu'elle soit publiée sous licence [MIT](./LICENSE).
