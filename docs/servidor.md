# Servidor definitivo

## Copias de seguridad

Cuando el sistema esté en el servidor definitivo, hay que hacer copias de la base de producción. La base de desarrollo de esta computadora no sirve para recuperar el trabajo de la asociación.

En ese servidor:

1. Hacer una copia diaria de la base `fruticultores_llano_bonito` con `pg_dump`.
2. Guardar esa copia fuera del mismo servidor, no solo en el disco donde corre PostgreSQL.
3. Restaurar una copia en una base de prueba y comprobar que los datos abren.
4. Conservar varias copias, no únicamente la del último día.

La API de producción debe seguir entrando como `wardi_app`. El usuario `postgres` queda para las migraciones y para generar la copia.
