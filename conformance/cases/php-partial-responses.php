<?php

declare(strict_types=1);

// Real cURL loses the body on a short transfer but retains any HTTP status it received.
$server = stream_socket_server('tcp://127.0.0.1:0');
if (false === $server) { exit(1); }
echo stream_socket_get_name($server, false)."\n";
flush();
foreach ([0, 422, 200] as $status) {
    $connection = stream_socket_accept($server, 4);
    if (false === $connection || !str_starts_with((string) fgets($connection), 'DELETE /v1/payroll/pay-run-items/')) { exit(1); }
    while (false !== ($line = fgets($connection)) && '' !== trim($line)) {}
    if (0 !== $status) {
        fwrite($connection, "HTTP/1.1 $status Fixture\r\nContent-Length: 100\r\nConnection: close\r\n\r\n{");
    }
    fclose($connection);
}
fclose($server);
