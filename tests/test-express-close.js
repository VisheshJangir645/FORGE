const express = require('express');
const app = express();

app.post('/test', (req, res) => {
    console.log("Request received!");
    req.on('close', () => {
        console.log("Request closed!");
    });
    
    setTimeout(() => {
        console.log("Sending response...");
        res.end("Done");
    }, 2000);
});

const server = app.listen(3000, () => {
    console.log("Listening on 3000");
    
    fetch('http://localhost:3000/test', {
        method: 'POST',
        body: 'hello'
    }).then(res => res.text()).then(t => {
        console.log("Fetch received:", t);
        server.close();
    });
});
