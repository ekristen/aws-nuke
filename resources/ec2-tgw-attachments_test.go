package resources

import (
	"errors"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"

	"github.com/aws/aws-sdk-go/aws/request" //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/ec2" //nolint:staticcheck
)

func Test_EC2TGWAttachment_Remove(t *testing.T) {
	attachmentID := ptr.String("tgw-attach-1234567890abcdef0")
	const vpnError = "VPN attachment is deleted by EC2VPNConnection"

	cases := []struct {
		name         string
		resourceType *string
		wantInput    any
		apiErr       error
		wantErr      string
	}{
		{
			name:         "VPC",
			resourceType: ptr.String(ec2.TransitGatewayAttachmentResourceTypeVpc),
			wantInput:    &ec2.DeleteTransitGatewayVpcAttachmentInput{TransitGatewayAttachmentId: attachmentID},
		},
		{
			name:         "peering",
			resourceType: ptr.String(ec2.TransitGatewayAttachmentResourceTypePeering),
			wantInput:    &ec2.DeleteTransitGatewayPeeringAttachmentInput{TransitGatewayAttachmentId: attachmentID},
		},
		{
			name:         "connect",
			resourceType: ptr.String(ec2.TransitGatewayAttachmentResourceTypeConnect),
			wantInput:    &ec2.DeleteTransitGatewayConnectInput{TransitGatewayAttachmentId: attachmentID},
		},
		{
			name:         "EC2 error",
			resourceType: ptr.String(ec2.TransitGatewayAttachmentResourceTypePeering),
			wantInput:    &ec2.DeleteTransitGatewayPeeringAttachmentInput{TransitGatewayAttachmentId: attachmentID},
			apiErr:       errors.New("access denied"),
		},
		{
			name:         "vpn",
			resourceType: ptr.String(ec2.TransitGatewayAttachmentResourceTypeVpn),
			wantErr:      vpnError,
		},
		{
			name:         "legacy VPN casing",
			resourceType: ptr.String("VPN"),
			wantErr:      vpnError,
		},
		{
			name:         "Direct Connect gateway",
			resourceType: ptr.String(ec2.TransitGatewayAttachmentResourceTypeDirectConnectGateway),
			wantErr:      "unsupported transit gateway attachment ResourceType \"direct-connect-gateway\"",
		},
		{
			name:         "TGW peering",
			resourceType: ptr.String(ec2.TransitGatewayAttachmentResourceTypeTgwPeering),
			wantErr:      "unsupported transit gateway attachment ResourceType \"tgw-peering\"",
		},
		{
			name:    "missing ResourceType",
			wantErr: "missing transit gateway attachment ResourceType",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			svc := ec2.New(testListerOpts.Session)
			var inputs []any
			svc.Handlers.Clear()
			svc.Handlers.Send.PushBack(func(r *request.Request) {
				inputs = append(inputs, r.Params)
				r.Error = c.apiErr
			})

			attachment := EC2TGWAttachment{
				svc: svc,
				tgwa: &ec2.TransitGatewayAttachment{
					ResourceType:               c.resourceType,
					TransitGatewayAttachmentId: attachmentID,
				},
			}
			err := attachment.Remove(t.Context())

			if c.wantErr != "" {
				assert.EqualError(t, err, c.wantErr)
				assert.Empty(t, inputs)
				return
			}

			assert.ErrorIs(t, err, c.apiErr)
			assert.Equal(t, []any{c.wantInput}, inputs)
		})
	}
}

func Test_EC2TGWAttachment_String_MissingResourceType(t *testing.T) {
	attachment := EC2TGWAttachment{
		tgwa: &ec2.TransitGatewayAttachment{TransitGatewayAttachmentId: ptr.String("tgw-attach-123")},
	}

	assert.Equal(t, "tgw-attach-123()", attachment.String())
}
