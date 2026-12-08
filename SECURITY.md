# Politique de sécurité

## Signaler une vulnérabilité

Si vous découvrez une faille de sécurité dans **Estima**, merci de **ne pas ouvrir d'issue publique**.

Signalez-la de préférence via les **GitHub Security Advisories** privées du dépôt (*Security → Advisories → Report a vulnerability*).

Indiquez si possible :
- la version ou le commit concerné ;
- les étapes pour reproduire le problème ;
- l'impact potentiel.

## Bonnes pratiques de déploiement

- Utilisez un `API_TOKEN` aléatoire long (au moins 32 octets, ex. `openssl rand -hex 32`) et ne le commitez jamais dans le dépôt.
- Déployez Estima derrière HTTPS pour protéger l'en-tête `Authorization: Bearer …` en transit.
