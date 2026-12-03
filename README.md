# Pokécote

Scanne une carte Pokémon, choisis la langue et l'état, et obtiens le **vrai prix Cardmarket**, les dernières ventes eBay (facultatif) et une courbe d'évolution.

## Lancer

Il faut [Node.js](https://nodejs.org) 18 ou plus (version LTS). Aucune installation de paquet.

**Sous Windows :** double-clique sur `start.bat`. Ne double-clique pas sur `server.js` : Windows l'ouvrirait avec son lecteur de scripts et afficherait une erreur de syntaxe.

**Ou dans un terminal :**

```
cd pokecote-server
node server.js
```

Puis ouvre http://127.0.0.1:3000. Les prix Cardmarket marchent tout de suite, sans clé.

## Sur ton téléphone

Le téléphone et le PC doivent être sur le même Wi-Fi, et le PC doit rester allumé avec le serveur lancé.

1. Sur le PC, double-clique sur `start-telephone.bat` (au lieu de `start.bat`).
2. Si Windows demande d'autoriser l'accès, coche « Réseaux privés » puis « Autoriser ».
3. Dans la fenêtre, repère la ligne « Sur ton téléphone (même Wi-Fi) : http://192.168.x.x:3000 » et tape cette adresse dans le navigateur du téléphone.
4. Pour avoir une icône sur l'écran d'accueil : menu du navigateur, « Ajouter à l'écran d'accueil ».

Le bouton « Prendre une photo » ouvre l'appareil photo du téléphone. N'ouvre ce serveur qu'aux appareils de ta maison (ne le mets pas en accès Internet), car il utilise tes clés.

## Réglages facultatifs (fichier `.env`)

Copie `.env.example` en `.env` et remplis ce que tu veux.

| Fonction | Ce qu'il faut |
|---|---|
| Reconnaissance par photo, plus précise | `ANTHROPIC_API_KEY` (clé de l'API Anthropic, payante à l'usage). **Facultatif** : sans elle, la page lit la carte gratuitement avec un module de lecture de texte (OCR) qui tourne dans ton navigateur. Il demande une connexion Internet au premier lancement et peut se tromper : vérifie toujours la carte proposée. La saisie manuelle reste disponible. |
| Ventes eBay | `EBAY_CLIENT_ID` et `EBAY_CLIENT_SECRET`. eBay réserve l'accès aux ventes terminées (Marketplace Insights) à certains comptes. Sans cet accès, la page affiche un lien vers les ventes terminées sur eBay. |

Pour utiliser le site depuis ton téléphone sur ton réseau, mets `HOST=0.0.0.0`. Dans ce cas, n'expose pas le serveur à Internet, car il utilise tes clés.

## D'où viennent les prix

- **Cardmarket** : via l'API gratuite TCGdex (sans clé). Elle donne, par carte, la tendance, le prix le plus bas et les moyennes sur 1, 7 et 30 jours, mis à jour chaque jour.
- **Langue et état** : Cardmarket ne donne qu'un prix par carte dans cette source. La page applique un coefficient : Near Mint en français = prix de base (×1), Mint = ×2,5, Played ×0,55, etc. Ce sont des estimations. Tu peux les changer en haut du script de `public/index.html` (tableaux `LANGS` et `CONDS`).
- **Courbe** : le serveur enregistre un point par jour et par carte dans `data/history.json`. Au début, la courbe est tracée avec les moyennes 30 j, 7 j et 1 j. Elle se complète avec les jours.
- Pour que l'historique se remplisse même les jours où tu ne consultes pas la carte, lance chaque jour `node server.js --snapshot` (cron sous Linux et macOS, planificateur de tâches sous Windows).

## Fichiers

- `server.js` : le serveur (prix, historique, eBay, reconnaissance)
- `public/index.html` : la page
- `.env.example` : modèle de réglages
