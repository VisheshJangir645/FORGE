const express = require('express');
const app1 = express();
const app2 = express();

const server1 = app1.listen(4571, '127.0.0.1', () => {
    console.log("App1 bound to 127.0.0.1:4571");
    
    app2.listen(4571, '127.0.0.1', () => {
        console.log("App2 ALSO bound to 127.0.0.1:4571? This shouldn't happen!");
        server1.close();
    }).on('error', (e) => {
        console.log("App2 failed as expected:", e.code);
        // Clean up app1 so the process exits
        server1.close();
    });
});
