# Cambios y publicaciones del tracker

## Probar un cambio

1. Parte de `main` actualizado y abre una rama corta para un cambio concreto, por ejemplo `fix/lectura-mesos`.
2. Abre un pull request hacia `main`. Describe el problema, qué cambiaste y cómo comprobaste el resultado. GitHub Actions instala las dependencias, comprueba la sintaxis, prepara el lector OCR y ejecuta las pruebas.
3. Para cambios que afecten a la captura, ejecuta también `node scripts/replay-capture.mjs --slow` y reproduce los vídeos de referencia cuando corresponda. En el metro deben contarse seis recogidas por 396 mesos y en el bosque catorce por 1.159. Comprueba el total antes de abrir el inventario y los campos al finalizar. Los vídeos se prueban localmente. [Procedimiento y valores esperados](docs/auditoria-y-plan-captura.md)
4. Revisa las diferencias y los resultados en el pull request. Integra en `main` tras pasar las comprobaciones.

## Publicar y guardar una copia

Publica el contenido de `dist/`, incluido `vendor/`, en `gh-pages` para distribuir una versión. Comprueba el despliegue de Pages y los archivos servidos. Etiqueta el commit fuente con una versión y el commit servido con la etiqueta correspondiente bajo `pages/`. Usa etiquetas nuevas para cada publicación, también si solo cambian los datos.

La primera referencia estable bajo este flujo es `v0.9.9`, con el catálogo del 9 de diciembre, y su publicación es `pages/v0.9.9`. Para guardar ambas ramas, sus etiquetas y el historial en otra ubicación, ejecuta desde el repositorio actualizado:

```sh
git bundle create MSproject-tracker-v0.9.9.bundle main gh-pages --tags
git bundle verify MSproject-tracker-v0.9.9.bundle
```

Para comprobar la recuperación en otro directorio:

```sh
git clone --branch main MSproject-tracker-v0.9.9.bundle tracker-restaurado
git -C tracker-restaurado fsck --full
```

## Recuperar una publicación

En una copia limpia de la rama `gh-pages`, selecciona la etiqueta publicada que quieres recuperar. Estos comandos preparan un commit nuevo con el contenido exacto de esa versión:

```sh
git restore --source=pages/v0.9.9 --staged --worktree -- .
git diff --cached --stat
git commit -m "Restaurar publicación v0.9.9"
```

Tras revisar el commit, publica con `git push origin gh-pages` y verifica la página. El historial de publicaciones conserva el cambio y su recuperación. Las sesiones y perfiles de cada jugador se guardan en su navegador y requieren su propia copia.
