import { isIPhone, isPhone } from '../lib/phoneCamera';

/** How to switch location back on for this page, for the kind of device in the shopper's hand only. */
export function LocationSteps() {
  if (isIPhone()) {
    return (
      <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[0.8rem]">
        <li>
          Open <b>Settings</b>, then <b>Privacy &amp; Security</b>, then <b>Location Services</b>, and make sure it is on.
        </li>
        <li>
          In Safari, tap <b>aA</b> in the address bar, then <b>Website Settings</b>, then <b>Location</b>.
        </li>
        <li>
          Choose <b>Allow</b>.
        </li>
      </ol>
    );
  }
  return (
    <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[0.8rem]">
      <li>
        {isPhone() ? 'Tap' : 'Click'} the small icon next to the address at the top.
      </li>
      <li>
        {isPhone() ? 'Tap' : 'Open'} <b>Permissions</b>, then <b>Location</b>.
      </li>
      <li>
        Choose <b>Allow</b>.
      </li>
    </ol>
  );
}
