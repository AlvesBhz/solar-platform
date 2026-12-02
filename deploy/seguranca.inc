# Cabeçalhos de segurança, incluídos em cada bloco (no Nginx, um add_header dentro do location anula os de fora).
# A CSP de cada página vem no próprio HTML; aqui só o que a meta não consegue: proibir moldura.
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header X-Frame-Options "DENY" always;
add_header Content-Security-Policy "frame-ancestors 'none'" always;
add_header Permissions-Policy "camera=(self), geolocation=(self), microphone=()" always;
