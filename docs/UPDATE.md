# Mises à jour — statut

La vérification et l’installation automatiques de versions GitHub Releases ne sont **pas encore
intégrées ni validées**. La machine de développement peut compiler une build locale, mais cela ne
constitue pas un mécanisme public d’auto-update.

Avant l’existence d’une release officielle :

1. Vérifiez le dépôt `https://github.com/visionxofficiel/2.0-CODE` et l’URL de release dans un
   navigateur.
2. Utilisez seulement un asset publié par le projet et inspectez sa provenance/checksum quand ils
   sont disponibles.
3. N’exécutez pas une commande npm ou un binaire copié d’un miroir tiers présenté comme officiel.

## Comportement prévu, non disponible aujourd’hui

Une implémentation future devrait vérifier GitHub Releases sans bloquer le démarrage, rester silencieuse
hors réseau, proposer l’installation plutôt que remplacer silencieusement l’exécutable, vérifier un
`SHA256SUMS.txt`, permettre un refus/opt-out et conserver un rollback. Aucun de ces points ne doit être
annoncé comme effectif avant que le code et les tests correspondants existent et qu’une release réelle
ait passé la validation.

## Désactivation

Il n’y a actuellement aucune vérification automatique à désactiver dans la version source préparée.
Si une version future ajoute une requête réseau de vérification, son option de désactivation sera
documentée ici avant publication.
