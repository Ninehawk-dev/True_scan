import { describe, expect, it } from 'vitest';
import { asContactLink, asWebLink } from './links';

describe('links as people type them', () => {
  it.each([
    ['98765 43210', 'tel:98765 43210'],
    ['+91 (731) 400-1234', 'tel:+91 731 400-1234'],
    ['care@shop.example', 'mailto:care@shop.example'],
    ['www.shop.example/recall', 'https://www.shop.example/recall'],
    ['https://shop.example', 'https://shop.example'],
    ['tel:+911234567', 'tel:+911234567'],
    ['ask the shop', 'ask the shop'],
    ['', ''],
  ])('%s', (typed, link) => expect(asContactLink(typed)).toBe(link));

  it('never makes a web address of a phone number', () => expect(asWebLink('98765 43210')).toBe('98765 43210'));
});
