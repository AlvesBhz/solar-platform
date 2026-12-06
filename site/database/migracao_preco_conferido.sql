-- Preço conferido na hora de reservar: a função "reservar" compara o total que o hóspede viu na tela com o
-- valor de agora (consultar_disponibilidade) antes de segurar as datas. Para isso o service_role precisa executá-la
-- (só leitura; o site anônimo já a executa).
grant execute on function "SE".consultar_disponibilidade(date, date, int, int, int, int) to service_role;
