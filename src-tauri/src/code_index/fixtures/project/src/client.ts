export class Client {
  status = 'idle';

  send(message: string) {
    this.status = message;
  }
}

export const client = new Client();
client.send('ready');
