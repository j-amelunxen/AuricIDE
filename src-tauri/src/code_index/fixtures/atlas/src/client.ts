export class Client {
  send(message: string) {
    return message.length;
  }
}

export const client = new Client();
